import { Inject, Injectable, Logger } from "@nestjs/common";
import type { OnApplicationShutdown } from "@nestjs/common";
import { Interval } from "@nestjs/schedule";

import { ErrorCodes } from "../../../common/utils/error-codes";
import { failureKind } from "../../../common/utils/failure-kind";
import { AppError, success } from "../../../common/utils/fp-utils";
import type { Result } from "../../../common/utils/fp-utils";
import type { ClaimedOperation } from "../../core/models/newsletter-operation.model";
import { NEWSLETTER_WRITE_PORT } from "../../core/ports/newsletter.port";
import type { NewsletterStatus, NewsletterWritePort } from "../../core/ports/newsletter.port";
import { NewsletterOperationRepository } from "../../core/repositories/newsletter-operation.repository";

/**
 * `retried` is a counted failure on its way up the ladder; `deferred` is a row put back because
 * Mailchimp refused our key, or because a request ran it early, which costs it nothing. `skipped`
 * had nothing left to do, and `dropped` was a row its request had already answered for.
 */
export interface NewsletterDrainCounts {
  done: number;
  retried: number;
  deferred: number;
  skipped: number;
  failed: number;
  dropped: number;
}

/**
 * No single attempt legitimately takes this long, so a claim older than it was abandoned.
 * Only true while Mailchimp's own timeouts stay under it: see the HTTP timeout in
 * `MailchimpModule`.
 */
export const LEASE_MS = 5 * 60_000;

/** The wait before attempts two through five; the fifth failure is the last. */
export const RETRY_WAITS_MS = [60_000, 5 * 60_000, 15 * 60_000, 60 * 60_000];

const MAX_ATTEMPTS = RETRY_WAITS_MS.length + 1;

const INTERVAL_MS = 15_000;

/**
 * Mailchimp refusing our own key is the same for every row, and counting it against each row
 * would only give up writes that were never the problem. Such a row waits this long and keeps its
 * count.
 */
const OUTAGE_RETRY_MS = 5 * 60_000;

/**
 * Calls are sequential and an unreachable Mailchimp costs up to its timeout per row, so after
 * this many unanswered or refused-key calls in a row the drain stops and leaves the rest to the
 * next poll.
 */
const OUTAGE_BREAK = 3;

/**
 * How long one attempt may take, all of it: the account lookup, the calls and the write that
 * records the outcome. Well under the lease, so an attempt that hangs is given up on here
 * rather than left for another runner to take over mid-flight. Mailchimp's calls time out at
 * 30 seconds each, and an attempt makes at most four.
 */
export const ATTEMPT_DEADLINE_MS = 3 * 60_000;

/** How long a finished subscribe waits for the request that wrote it to read it. */
const DONE_KEPT_MS = 60_000;

/** Named so a spec can assert the harness left it off the schedule. */
export const NEWSLETTER_QUEUE_INTERVAL = "newsletter-queue";

const NOT_CONFIGURED = String(ErrorCodes.MAILCHIMP_NOT_CONFIGURED);

type RowOutcome = keyof NewsletterDrainCounts;

/** What came of one row, and Mailchimp's own error when a call of it failed. */
export interface HandledRow {
  outcome: RowOutcome;
  outage: boolean;
  error?: AppError;
}

/** What the row's account is now: closed, or holding which address. */
interface RowAccount {
  closed: boolean;
  address: string | null;
}

/**
 * What a failed call means. Mailchimp's own answer decides where there is one: a rate limit or a
 * server error passes, a refusal does not, and our key refused is an outage. No answer at all
 * passes too, but says Mailchimp may be down. An environment without a newsletter has nothing to
 * do.
 */
function classify(error: unknown): "retry" | "unanswered" | "outage" | "refusal" | "nothing" {
  if (!(error instanceof AppError)) return "retry";
  if (error.code === NOT_CONFIGURED) return "nothing";
  const answer = error.details as { reached?: unknown; httpStatus?: unknown } | undefined;
  if (answer?.reached === false) return "unanswered";
  const status = answer?.httpStatus;
  if (typeof status !== "number") return "retry";
  if (status === 401 || status === 403) return "outage";
  if (status === 429 || status >= 500) return "retry";
  return "refusal";
}

function contactWritten(error: AppError): boolean {
  return (error.details as { contactWritten?: unknown } | undefined)?.contactWritten === true;
}

/**
 * Every server drains the newsletter queue. Postgres preserves the order of operations
 * on each address. Requests use `startRequestAttempt()` to claim their rows and any
 * earlier operations on the same addresses. An attempt can finish after the request
 * stops waiting. The worker picks up remaining rows in `drain()`.
 */
@Injectable()
export class NewsletterQueueWorker implements OnApplicationShutdown {
  private readonly logger = new Logger(NewsletterQueueWorker.name);
  private running: Promise<NewsletterDrainCounts> | null = null;
  private stopping = false;
  /** Overridden only by specs that cannot wait for the real ones. */
  timings = {
    leaseMs: LEASE_MS,
    attemptDeadlineMs: ATTEMPT_DEADLINE_MS,
    retryWaitsMs: RETRY_WAITS_MS as readonly number[],
    outageRetryMs: OUTAGE_RETRY_MS,
    doneKeptMs: DONE_KEPT_MS,
  };
  private readonly inFlight = new Set<Promise<unknown>>();
  /** A nudge that arrived mid-drain; the running drain owes it one more look. */
  private nudged = false;

  constructor(
    private readonly operations: NewsletterOperationRepository,
    @Inject(NEWSLETTER_WRITE_PORT) private readonly newsletter: NewsletterWritePort,
  ) {}

  @Interval(NEWSLETTER_QUEUE_INTERVAL, INTERVAL_MS)
  async drainOnSchedule(): Promise<void> {
    await this.drain();
  }

  /**
   * Called right after rows are written that nobody waits for, so the common case leaves within
   * a second instead of waiting for the next tick. Not awaited: the request has already returned.
   */
  nudge(): void {
    if (this.running) {
      this.nudged = true;
      return;
    }

    void this.drain();
  }

  /**
   * Stop claiming new rows and wait for the drain and request-owned attempts.
   */
  async onApplicationShutdown(): Promise<void> {
    this.stopping = true;
    await Promise.allSettled([this.running, ...this.inFlight]);
  }

  get isStopping(): boolean {
    return this.stopping;
  }

  /**
   * Claims and runs one row at a time until nothing is due. A second call while one is running
   * returns at once; the running drain picks up whatever it would have.
   */
  async drain(): Promise<NewsletterDrainCounts> {
    const counts: NewsletterDrainCounts = {
      done: 0,
      retried: 0,
      deferred: 0,
      skipped: 0,
      failed: 0,
      dropped: 0,
    };
    if (this.stopping || this.running) {
      return counts;
    }

    this.running = this.drainRows(counts);
    try {
      return await this.running;
    } finally {
      this.running = null;
      this.nudged = false;
    }
  }

  private async drainRows(counts: NewsletterDrainCounts): Promise<NewsletterDrainCounts> {
    let outageStreak = 0;

    try {
      const swept = await this.operations.sweepDone(this.timings.doneKeptMs);
      if (swept.isFailure()) {
        this.logger.error({
          msg: "Could not sweep finished newsletter rows",
          errorCode: ErrorCodes.INTERNAL_SERVER_ERROR,
          operation: "newsletter-queue",
          failure: failureKind(swept.error),
        });
      }

      for (;;) {
        if (this.stopping) {
          break;
        }

        const claim = await this.operations.claimDue(this.timings.leaseMs);

        if (claim.isFailure()) {
          this.logger.error({
            msg: "Failed to claim a newsletter row",
            errorCode: ErrorCodes.INTERNAL_SERVER_ERROR,
            operation: "newsletter-queue",
            failure: failureKind(claim.error),
          });
          break;
        }

        if (claim.value === null) {
          // A nudge that landed while this drain was running means a row was written after
          // the claim that found nothing; look once more rather than leave it.
          if (this.nudged) {
            this.nudged = false;
            continue;
          }
          break;
        }

        const { outcome, outage } = await this.attemptUnderDeadline(claim.value);
        counts[outcome] += 1;

        outageStreak = outage ? outageStreak + 1 : 0;
        if (outageStreak >= OUTAGE_BREAK) {
          this.logger.warn({
            msg: "Mailchimp unreachable or refusing our key; stopping this drain until the next poll",
            operation: "newsletter-queue",
            consecutive: outageStreak,
          });
          break;
        }
      }
    } catch (error) {
      this.logger.error({
        msg: "Unexpected error draining the newsletter queue",
        errorCode: ErrorCodes.INTERNAL_SERVER_ERROR,
        operation: "newsletter-queue",
        failure: failureKind(error),
      });
    }

    if (Object.values(counts).some((count) => count > 0)) {
      this.logger.log({
        msg: "Drained the newsletter queue",
        operation: "newsletter-queue",
        ...counts,
      });
    }

    return counts;
  }

  /** Track the claim and outcome together even if the request has stopped waiting. */
  startRequestAttempt(ids: readonly string[], attempted: readonly string[]) {
    const claim = this.operations.claimAmong(ids, attempted, this.timings.leaseMs);
    const handled = claim.then((result) =>
      result.isSuccess() && result.value !== null
        ? this.attemptUnderDeadline(result.value)
        : undefined,
    );
    this.inFlight.add(handled);
    const forget = () => this.inFlight.delete(handled);
    void handled.then(forget, forget);
    return { claim, handled };
  }

  /** Run and record one row under a deadline shorter than its lease. */
  private async attemptUnderDeadline(row: ClaimedOperation): Promise<HandledRow> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<"deadline">((resolve) => {
      timer = setTimeout(() => resolve("deadline"), this.timings.attemptDeadlineMs);
    });

    try {
      const attempt = this.execute(row).then(
        (handled) => ({ handled }) as const,
        (error: unknown) => ({ error }) as const,
      );
      const finished = await Promise.race([attempt, deadline]);

      if (finished === "deadline") {
        // The attempt is let go rather than waited on; the fence on its claim stops any write
        // it still makes from landing on a row somebody else now owns.
        void attempt.then(() => {
          this.logger.warn({
            msg: "A newsletter row finished after its deadline; its result was dropped",
            operation: "newsletter-queue",
            kind: row.kind,
          });
        });

        // Counted, never treated as an outage. Mailchimp's own timeouts sit well inside this
        // deadline, so one that cannot be reached has already been reported as one by the time
        // it fires; what is left is a stall on our side.
        return this.recordFailure(row, null, "ATTEMPT_DEADLINE");
      }

      if ("error" in finished) {
        return this.recordFailure(row, null, failureKind(finished.error));
      }

      return finished.handled;
    } finally {
      clearTimeout(timer);
    }
  }

  private async execute(row: ClaimedOperation): Promise<HandledRow> {
    // Its request answered the person and stopped waiting while a call was under way, and the
    // runner of that call never came back: nobody wants it run again.
    if (row.abandoned) {
      return this.recordDropped(row);
    }

    const found = await this.accountOf(row);
    // A lookup that failed says nothing about the account, so this attempt retries.
    if (found.isFailure()) {
      return this.recordFailure(row, null, failureKind(found.error));
    }
    const account = found.value;

    // The claim counts a lease expiry as an attempt, so a row whose handling never reaches an
    // outcome arrives here with its count already spent. Giving up is the whole point of
    // counting it: otherwise it is reclaimed every five minutes forever. An erasure is owed
    // whatever it costs, so it is never given up on for want of an answer.
    if (row.attempts >= MAX_ATTEMPTS && row.kind !== "erase") {
      return this.markFailed(row, account, row.attempts, "LEASE_EXPIRED");
    }

    switch (row.kind) {
      case "subscribe_pending":
        return this.call(row, account, () => this.newsletter.subscribePending(row.address));
      case "move": {
        // Another account's given-up row says its contact is still at this address. Carrying
        // it off would hand that contact to this account's new address.
        const claimed = await this.operations.isClaimedByAnother(row.address, row.userId);
        if (claimed.isFailure()) {
          return this.recordFailure(row, account, failureKind(claimed.error));
        }
        if (claimed.value) {
          return this.recordSkipped(row, "CLAIMED_BY_ANOTHER_ACCOUNT");
        }
        // Run for a closed account too: its erasures queue behind this row and find the
        // contact wherever it lands.
        const to = row.toAddress ?? row.address;
        return this.call(row, account, () => this.newsletter.moveSubscription(row.address, to));
      }
      case "subscribe":
      case "unsubscribe":
        // A closed account's erasures cover every address its rows name.
        if (account.closed) {
          return this.recordSkipped(row, "ACCOUNT_CLOSED");
        }
        return this.call(row, account, () =>
          row.kind === "subscribe"
            ? this.newsletter.subscribeDirect(row.address)
            : this.newsletter.unsubscribe(row.address),
        );
      case "erase":
        return this.call(row, account, () => this.newsletter.deleteMember(row.address));
    }
  }

  private async accountOf(row: ClaimedOperation): Promise<Result<RowAccount>> {
    if (row.kind === "subscribe_pending" || row.userId === null) {
      return success({ closed: row.kind !== "subscribe_pending", address: null });
    }
    const found = await this.operations.findAddressOf(row.userId);
    return found.isFailure()
      ? found
      : success({ closed: found.value === null, address: found.value });
  }

  private async call(
    row: ClaimedOperation,
    account: RowAccount,
    run: () => Promise<Result<unknown>>,
  ): Promise<HandledRow> {
    const called = await run();
    if (called.isSuccess()) {
      return this.recordDone(row, account, called.value);
    }

    const { error } = called;
    // The contact was written and only its classification failed: it is the subscriber's now,
    // whatever becomes of the rest of the row.
    if (row.kind === "subscribe" && contactWritten(error)) {
      await this.takeOver(row);
    }
    switch (classify(error)) {
      case "nothing":
        return this.recordSkipped(row, error.code);
      case "outage":
        return this.recordOutage(row, error);
      case "unanswered":
        return { ...(await this.recordFailure(row, account, error.code, error)), outage: true };
      case "refusal":
        return this.markFailed(row, account, row.attempts + 1, error.code, error);
      case "retry":
        return this.recordFailure(row, account, error.code, error);
    }
  }

  /**
   * Done; a subscribe a request waits on keeps what was accepted until the request reads it, and
   * a move or a cleanup that left the account's contact at an old address is kept as owed.
   */
  private async recordDone(
    row: ClaimedOperation,
    account: RowAccount,
    result: unknown,
  ): Promise<HandledRow> {
    const accepted: NewsletterStatus = result === "pending" ? "pending" : "subscribed";
    // Before the row stops being pending: until then a cleanup written for the address leaves
    // it alone, and after this nothing names it.
    if (row.kind === "subscribe") {
      await this.takeOver(row);
    }

    const leaves = row.kind === "move" || row.kind === "unsubscribe";
    const { userId } = row;

    this.recordOutcome(
      row,
      row.kind === "subscribe"
        ? await this.operations.markDone(row, accepted)
        : !leaves || userId === null
          ? await this.operations.finish(row)
          : result !== "contact"
            ? await this.operations.finishLeavingNothing(
                { ...row, userId },
                result === "moved" ? row.toAddress : null,
              )
            : row.address !== account.address
              ? await this.operations.markOwed({ ...row, userId })
              : await this.operations.finish(row),
      "done",
    );

    const covered = await this.operations.resolveCovered(row);
    if (covered.isFailure()) {
      this.logger.warn({
        msg: "Could not resolve newsletter rows a later one covered",
        operation: "newsletter-queue",
        kind: row.kind,
        failure: failureKind(covered.error),
      });
    }

    return { outcome: "done", outage: false };
  }

  private async takeOver(row: ClaimedOperation): Promise<void> {
    const taken = await this.operations.takeOverFor(row);
    if (taken.isFailure()) {
      this.logger.warn({
        msg: "Could not end the given-up rows of other accounts on a subscribed address",
        operation: "newsletter-queue",
        failure: failureKind(taken.error),
      });
    }
  }

  /**
   * A failure that might go differently: wait, then try again, up to five times. A row a
   * request ran before it was due keeps its tries and its schedule. An erasure keeps trying
   * after the fifth, at the last wait.
   */
  private async recordFailure(
    row: ClaimedOperation,
    account: RowAccount | null,
    reason: string,
    error?: AppError,
  ): Promise<HandledRow> {
    if (row.early) {
      return this.recordReleased(row, reason, false, error);
    }

    const attempts = row.attempts + 1;
    if (attempts >= MAX_ATTEMPTS && row.kind !== "erase") {
      return this.markFailed(row, account, attempts, reason, error);
    }
    if (attempts === MAX_ATTEMPTS) {
      this.logErasureOwed(row, attempts, reason);
    }

    this.logger.warn({
      msg: "A newsletter row failed, will retry",
      operation: "newsletter-queue",
      kind: row.kind,
      attempts,
      failure: reason,
    });

    const written = await this.operations.markRetry(row, {
      attempts,
      delayMs: this.timings.retryWaitsMs[Math.min(attempts, this.timings.retryWaitsMs.length) - 1],
      lastError: reason,
    });
    return this.endFailure(row, written, { outcome: "retried", outage: false, error });
  }

  /** Mailchimp unreachable or refusing our key: put the row back without spending a try. */
  private async recordOutage(row: ClaimedOperation, error: AppError): Promise<HandledRow> {
    if (row.early) {
      return this.recordReleased(row, error.code, true, error);
    }

    this.logger.warn({
      msg: "Mailchimp unreachable or refusing our key, will retry",
      operation: "newsletter-queue",
      kind: row.kind,
      attempts: row.attempts,
      failure: error.code,
    });

    const written = await this.operations.markRetry(row, {
      attempts: row.attempts,
      delayMs: this.timings.outageRetryMs,
      lastError: error.code,
    });
    return this.endFailure(row, written, { outcome: "deferred", outage: true, error });
  }

  /** A row taken ahead of its schedule failed in a way that can pass: its schedule stands. */
  private async recordReleased(
    row: ClaimedOperation,
    reason: string,
    outage: boolean,
    error?: AppError,
  ): Promise<HandledRow> {
    const written = await this.operations.release(row, reason);
    return this.endFailure(row, written, { outcome: "deferred", outage, error });
  }

  /** Nothing left to do for the row, which no retry would change. */
  private async recordSkipped(row: ClaimedOperation, reason: string): Promise<HandledRow> {
    this.logger.warn({
      msg: "Skipped a newsletter row",
      operation: "newsletter-queue",
      kind: row.kind,
      ...(row.userId === null ? {} : { userId: row.userId }),
      reason,
    });

    this.recordOutcome(row, await this.operations.finish(row), "skip");

    return { outcome: "skipped", outage: false };
  }

  /** Its request has answered the person and stopped waiting: it is ended, not run again. */
  private async recordDropped(row: ClaimedOperation): Promise<HandledRow> {
    this.logger.warn({
      msg: "Dropped a newsletter row its request had already answered for",
      operation: "newsletter-queue",
      kind: row.kind,
    });

    this.recordOutcome(row, await this.operations.finish(row), "drop");

    return { outcome: "dropped", outage: false };
  }

  /**
   * Terminal. A failed row keeps its address for whatever resolves it, except where nothing
   * ever could: a sign-up from the form has no account, and a closed account's erasures cover
   * its other rows. A path that could not tell the account looks it up here; when that fails
   * too, the row is kept.
   */
  private async markFailed(
    row: ClaimedOperation,
    given: RowAccount | null,
    attempts: number,
    reason: string,
    error?: AppError,
  ): Promise<HandledRow> {
    let account = given;
    if (account === null) {
      const found = await this.accountOf(row);
      if (found.isSuccess()) account = found.value;
    }

    const unresolvable =
      row.kind === "subscribe_pending" || (account?.closed === true && row.kind !== "erase");

    if (unresolvable) {
      const ended = await this.operations.finish(row);
      if (ended.isSuccess() && ended.value) this.logGaveUp(row, attempts, reason);
      this.recordOutcome(row, ended, "failure");
      return { outcome: "failed", outage: false, error };
    }

    const written = await this.operations.markFailed(row, { attempts, lastError: reason });
    if (written.isSuccess() && written.value) {
      this.logGaveUp(row, attempts, reason);
      if (row.kind === "erase") this.logErasureOwed(row, attempts, reason);
    }
    return this.endFailure(row, written, { outcome: "failed", outage: false, error });
  }

  /**
   * An erasure Mailchimp has not confirmed: the account is gone and its contact is not. Kept
   * apart from other failures so an alert can key on it.
   */
  private logErasureOwed(row: ClaimedOperation, attempts: number, reason: string): void {
    this.logger.error({
      msg: "A deleted account's newsletter erasure is still owed",
      errorCode: ErrorCodes.MAILCHIMP_DELETE_FAILED,
      operation: "newsletter-queue",
      ...(row.userId === null ? {} : { userId: row.userId }),
      attempts,
      failure: reason,
      gdprErasureComplete: false,
      requiresManualIntervention: true,
    });
  }

  private logGaveUp(row: ClaimedOperation, attempts: number, reason: string): void {
    this.logger.error({
      msg: "Gave up on a newsletter row",
      errorCode: ErrorCodes.INTERNAL_SERVER_ERROR,
      operation: "newsletter-queue",
      kind: row.kind,
      ...(row.userId === null ? {} : { userId: row.userId }),
      attempts,
      failure: reason,
    });
  }

  /**
   * A failure's write lands on nothing either because the claim was lost or because the
   * request that wrote the row has since given up on it; that one is ended instead.
   */
  private async endFailure(
    row: ClaimedOperation,
    written: Result<boolean>,
    handled: HandledRow,
  ): Promise<HandledRow> {
    if (written.isSuccess() && !written.value) {
      const dropped = await this.operations.drop(row);
      if (dropped.isSuccess() && dropped.value) {
        this.logger.warn({
          msg: "Dropped a newsletter row its request had already answered for",
          operation: "newsletter-queue",
          kind: row.kind,
        });
        return { ...handled, outcome: "dropped" };
      }
    }

    this.recordOutcome(row, written, handled.outcome);
    return handled;
  }

  /**
   * What became of the write that records an outcome. A write that fails is left to the lease;
   * a write that lands on nothing means this runner stalled past the lease and the row belongs
   * to whoever took it back, so its state is theirs to set, not ours.
   */
  private recordOutcome(row: ClaimedOperation, written: Result<boolean>, outcome: string): void {
    if (written.isFailure()) {
      this.logger.error({
        msg: "Could not record a newsletter row's outcome; the lease will offer it again",
        errorCode: ErrorCodes.INTERNAL_SERVER_ERROR,
        operation: "newsletter-queue",
        kind: row.kind,
        outcome,
        failure: failureKind(written.error),
      });
      return;
    }

    if (!written.value) {
      this.logger.warn({
        msg: "Lost the claim on a newsletter row before recording its outcome",
        operation: "newsletter-queue",
        kind: row.kind,
        outcome,
      });
    }
  }
}
