import { Injectable, Logger } from "@nestjs/common";

import { ErrorCodes } from "../../../common/utils/error-codes";
import { failureKind } from "../../../common/utils/failure-kind";
import { AppError, failure, success } from "../../../common/utils/fp-utils";
import type { Result } from "../../../common/utils/fp-utils";
import type { WrittenChoice } from "../../core/models/newsletter-operation.model";
import type { NewsletterStatus } from "../../core/ports/newsletter.port";
import { NewsletterOperationRepository } from "../../core/repositories/newsletter-operation.repository";
import { NewsletterQueueWorker } from "./newsletter-queue.worker";

/** How long a request waits for its rows before it answers that the newsletter is unreachable. */
const REQUEST_WAIT_MS = 8_000;

const POLL_MS = 100;

/** What a request answers: what the provider accepted, or why it could not be asked. */
export type RequestAnswer = Result<NewsletterStatus | null>;

interface RunResult {
  settled: boolean;
  /** Mailchimp's own error from the last call made for a row the request waits on. */
  error?: AppError;
}

/** Waits for `work`, but no longer than `ms`; the work carries on either way. */
async function within<T>(work: Promise<T>, ms: number): Promise<T | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<undefined>((resolve) => {
        timer = setTimeout(() => resolve(undefined), Math.max(ms, 0));
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * What a request does with the newsletter's queue: runs its own rows, and the rows ahead of
 * them, in its own process through the worker, waits a few seconds for them, and answers from
 * them. The worker's timer picks up whatever is left.
 */
@Injectable()
export class NewsletterRequestService {
  private readonly logger = new Logger(NewsletterRequestService.name);

  /** Overridden only by specs that cannot wait for the real ones. */
  timings = { requestWaitMs: REQUEST_WAIT_MS, pollMs: POLL_MS };

  constructor(
    private readonly operations: NewsletterOperationRepository,
    private readonly worker: NewsletterQueueWorker,
  ) {}

  /**
   * Runs `ids` and the rows ahead of them until the rows in `waitFor` are no longer pending,
   * each row at most once. It stops at the limit; at once when nothing it waits on can change
   * before a retry comes due; and at the first answer that Mailchimp cannot be reached or refuses
   * our key, since the person is waiting and another call would not change what they are told.
   */
  async runUntilSettled(ids: readonly string[], waitFor: readonly string[]): Promise<RunResult> {
    const deadline = Date.now() + this.timings.requestWaitMs;
    const attempted: string[] = [];
    let error: AppError | undefined;
    let nothingToRun = false;

    for (;;) {
      const states = await this.operations.statesOf(waitFor);
      if (states.isFailure()) return { settled: false, error };
      if (waitFor.every((id) => states.value.get(id)?.status !== "pending")) {
        return { settled: true, error };
      }
      if (nothingToRun || this.worker.isStopping || Date.now() >= deadline) {
        return { settled: false, error };
      }

      const claim = await this.operations.claimAmong(ids, attempted, this.worker.timings.leaseMs);
      if (claim.isFailure()) return { settled: false, error };
      if (claim.value !== null) {
        attempted.push(claim.value.id);
        // A call still under way when the wait is over finishes on its own.
        const handled = await within(this.worker.handle(claim.value), deadline - Date.now());
        if (handled?.error && waitFor.includes(claim.value.id)) error = handled.error;
        if (handled?.outage) return { settled: false, error };
        continue;
      }

      const progress = await this.operations.progressAmong(
        ids,
        attempted,
        this.worker.timings.leaseMs,
      );
      if (progress.isFailure()) return { settled: false, error };
      if (progress.value.running === 0 && progress.value.runnable === 0) {
        // Another runner may have settled its rows since they were read.
        nothingToRun = true;
        continue;
      }
      await new Promise((resolve) => setTimeout(resolve, this.timings.pollMs));
    }
  }

  /**
   * Waits for a request's choice, or for all of its rows, and answers from them as the route
   * answered before the queue: with Mailchimp's own error when a call for them failed. When the
   * wait is over first, its rows are given up on, as the person is told it did not work.
   */
  async answer(
    written: WrittenChoice,
    waitForAll: boolean,
    unavailableCode: ErrorCodes,
  ): Promise<RequestAnswer> {
    const own = [written.choiceId, ...written.cleanupIds];
    const waitFor = waitForAll ? own : [written.choiceId];

    const run = await this.runUntilSettled(own, waitFor);
    if (!run.settled) {
      await this.giveUp(own);
      return failure(run.error ?? unreachable(unavailableCode));
    }
    // The cleanups it did not wait for leave now rather than at the next tick.
    this.worker.nudge();

    const states = await this.operations.statesOf(waitFor);
    if (states.isFailure()) return states;
    const refused = waitFor
      .map((id) => states.value.get(id))
      .find((state) => state?.status === "failed");
    if (refused) {
      return failure(run.error ?? refusal(refused.lastError ?? unavailableCode));
    }

    const done = await this.operations.takeDone(written.choiceId);
    if (done.isFailure()) return done;
    return success(done.value as NewsletterStatus | null);
  }

  /**
   * The public form's sign-up: run it in order behind the rest. The form answers the same either
   * way, so a sign-up still waiting when the wait is over stays queued for the worker.
   */
  async signUp(rowId: string): Promise<boolean> {
    const run = await this.runUntilSettled([rowId], [rowId]);
    return run.settled;
  }

  private async giveUp(ids: readonly string[]): Promise<void> {
    const given = await this.operations.giveUp(ids);
    if (given.isFailure()) {
      this.logger.warn({
        msg: "Could not give up the newsletter rows a request stopped waiting for",
        operation: "newsletter-queue",
        failure: failureKind(given.error),
      });
    }
  }
}

const unreachable = (code: ErrorCodes) =>
  AppError.internal("The newsletter service could not be reached", code);

/** A refusal another runner recorded: the row kept its code, not Mailchimp's message. */
const refusal = (code: string) =>
  AppError.badRequest("The newsletter service refused the request", code);
