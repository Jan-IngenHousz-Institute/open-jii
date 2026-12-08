import { Inject, Injectable } from "@nestjs/common";

import {
  alias,
  and,
  eq,
  gt,
  inArray,
  isNull,
  lt,
  lte,
  ne,
  newsletterOperations,
  notExists,
  notInArray,
  or,
  profiles,
  sql,
  users,
} from "@repo/database";
import type { DatabaseInstance, DbOrTx, SQL, Transaction } from "@repo/database";

import { Result, tryCatch } from "../../../common/utils/fp-utils";
import { lockUserAccount } from "../../../sharing/core/resource-staffing";
import { zOperationKind, zOperationStatus } from "../models/newsletter-operation.model";
import type {
  ClaimedOperation,
  OperationClaim,
  OperationKind,
  OperationState,
  OperationStatus,
  WrittenChoice,
} from "../models/newsletter-operation.model";

/**
 * What a claim's `RETURNING` hands back. `claimed_at` comes back as text, because a raw
 * statement is not read through drizzle's column mappers: it is tagged `AT TIME ZONE 'UTC'` so
 * the offset travels with it, and parsed below. Left naive it would read as local time here and
 * as UTC everywhere else, and a claim read one way and fenced the other would never match.
 * `seq` is a bigint, which comes back as text the same way.
 */
type ClaimedOperationRow = Omit<ClaimedOperation, "kind" | "seq" | "claimedAt"> & {
  kind: string;
  seq: string;
  claimedAt: string;
};

/** The rows whose old addresses the switch unsubscribes: an owed one is for the deletion alone. */
const CLEANED_UP_FOR: OperationStatus[] = ["pending", "failed"];

/** The rows whose old addresses an account's deletion erases. */
const ERASED_FOR: OperationStatus[] = ["pending", "failed", "owed"];

/**
 * Truncated to milliseconds, the precision a claim survives a round trip at: Postgres stores
 * microseconds and a JavaScript `Date` holds milliseconds, so an untruncated stamp could not be
 * compared back, and every write after a claim is fenced on this value matching exactly.
 */
const CLAIM_STAMP = sql`date_trunc('milliseconds', now() AT TIME ZONE 'UTC')`;

/** The database clock, shifted: every time here is compared against the clock that stamped it. */
const databaseNow = (offsetMs = 0) =>
  sql`(now() AT TIME ZONE 'UTC') + make_interval(secs => ${offsetMs / 1000})`;

/** Takes the row the `picked` CTE chose. Retaking a claim past its lease counts the lost try. */
const CLAIM_PICKED = sql`
  UPDATE ${newsletterOperations}
  SET attempts = ${newsletterOperations.attempts}
                 + CASE WHEN ${newsletterOperations.claimedAt} IS NULL THEN 0 ELSE 1 END,
      claimed_at = ${CLAIM_STAMP},
      updated_at = ${CLAIM_STAMP}
  FROM picked
  WHERE ${newsletterOperations.id} = picked.id
  RETURNING ${newsletterOperations.id},
            ${newsletterOperations.seq}::text AS "seq",
            ${newsletterOperations.kind},
            ${newsletterOperations.userId} AS "userId",
            ${newsletterOperations.address},
            ${newsletterOperations.toAddress} AS "toAddress",
            ${newsletterOperations.attempts},
            ${newsletterOperations.abandoned},
            ${newsletterOperations.nextAttemptAt} > ${databaseNow()} AS "early",
            ${newsletterOperations.claimedAt} AT TIME ZONE 'UTC' AS "claimedAt"
`;

/**
 * The newsletter's queue: one row per write the provider is owed. A row runs only when no earlier
 * row still to run shares one of its addresses, and the claim gives each row to one runner.
 *
 * Whose contact an old address holds follows the rows. An account's rows to run or given up name
 * an old address while its contact may still be moved or unsubscribed there, and an `owed` row
 * names one where a finished move or cleanup left the contact behind, for the erasure at the
 * account's deletion. A signed-in account's subscribe to that address takes it over once Mailchimp
 * has accepted it. The public form proves nothing about the mailbox, so it takes nothing over.
 */
@Injectable()
export class NewsletterOperationRepository {
  constructor(
    @Inject("DATABASE")
    private readonly database: DatabaseInstance,
  ) {}

  /**
   * The person's choice for the account's current address, and an unsubscribe for every old
   * address its rows still name. Null when the account is gone.
   */
  writeChoice(
    userId: string,
    kind: "subscribe" | "unsubscribe",
  ): Promise<Result<WrittenChoice | null>> {
    return tryCatch(() =>
      this.database.transaction(async (tx) => {
        // Held to the end: an address change or a deletion waits, so the account's rows stay
        // its rows.
        if (!(await lockUserAccount(tx, userId, "share"))) return null;
        const address = await this.addressOf(tx, userId);
        if (address === null) return null;

        const old = (await this.oldAddressesOf(tx, userId)).filter((other) => other !== address);
        await this.lockAddresses(tx, [address, ...old]);
        const cleanups = await this.stillOwn(tx, userId, old);

        const choiceId = await this.insert(tx, { kind, userId, address });
        const cleanupIds: string[] = [];
        for (const cleanup of cleanups) {
          cleanupIds.push(await this.insert(tx, { kind: "unsubscribe", userId, address: cleanup }));
        }
        return { choiceId, cleanupIds };
      }),
    );
  }

  /** The public form's sign-up, which has no account. */
  writeSignUp(address: string): Promise<Result<string>> {
    return tryCatch(() =>
      this.database.transaction(async (tx) => {
        await this.lockAddresses(tx, [address]);
        return this.insert(tx, { kind: "subscribe_pending", userId: null, address });
      }),
    );
  }

  /**
   * Inside the account's deletion, after everything else it locks: an erasure for the address it
   * held and for every old address its rows still name or owe. Its given-up and owed rows go, as
   * these cover them.
   */
  async writeErasure(tx: Transaction, userId: string, address: string | null): Promise<string[]> {
    const old = (await this.oldAddressesOf(tx, userId, ERASED_FOR)).filter(
      (other) => other !== address,
    );
    const locked = address === null ? old : [address, ...old];
    if (locked.length === 0) return [];

    await this.lockAddresses(tx, locked);
    const erased = [
      ...(address === null ? [] : [address]),
      ...(await this.stillOwn(tx, userId, old, ERASED_FOR)),
    ];
    await tx
      .delete(newsletterOperations)
      .where(
        and(
          eq(newsletterOperations.userId, userId),
          inArray(newsletterOperations.status, ["failed", "owed"]),
        ),
      );

    const ids: string[] = [];
    for (const each of erased) {
      ids.push(await this.insert(tx, { kind: "erase", userId, address: each }));
    }
    return ids;
  }

  /** The address an open account holds, lowercased, or null when it is closed or gone. */
  async addressOf(db: DbOrTx, userId: string): Promise<string | null> {
    const accounts = await db
      .select({ email: users.email })
      .from(users)
      .leftJoin(profiles, eq(profiles.userId, users.id))
      .where(and(eq(users.id, userId), isNull(profiles.deletedAt)));
    return accounts.length > 0 ? accounts[0].email.toLowerCase() : null;
  }

  findAddressOf(userId: string): Promise<Result<string | null>> {
    return tryCatch(() => this.addressOf(this.database, userId));
  }

  /**
   * Whether another account's given-up or owed row still names this old address: its contact is
   * there, so nobody else's move carries it off or takes it on.
   */
  isClaimedByAnother(address: string, userId: string | null): Promise<Result<boolean>> {
    return tryCatch(async () => {
      const claims = await this.database
        .select({ id: newsletterOperations.id })
        .from(newsletterOperations)
        .where(
          and(
            eq(newsletterOperations.address, address),
            inArray(newsletterOperations.status, ["failed", "owed"]),
            ne(newsletterOperations.kind, "erase"),
            this.otherThan(userId),
          ),
        )
        .limit(1);
      return claims.length > 0;
    });
  }

  /**
   * A signed-in account's subscribe that Mailchimp accepted takes its address over, under the
   * address's lock: another account's rows that would still act on the contact there end. A
   * subscribe that is given up on or refused takes nothing, and the public form never calls this.
   */
  takeOverFor(row: Pick<ClaimedOperation, "address" | "seq" | "userId">): Promise<Result<void>> {
    return tryCatch(async () => {
      const { userId } = row;
      if (userId === null) return;
      await this.database.transaction(async (tx) => {
        await this.lockAddresses(tx, [row.address]);
        await tx.delete(newsletterOperations).where(
          and(
            eq(newsletterOperations.address, row.address),
            this.otherThan(userId),
            or(
              eq(newsletterOperations.status, "owed"),
              and(
                eq(newsletterOperations.status, "failed"),
                ne(newsletterOperations.kind, "erase"),
              ),
              // The one place an erasure is cancelled: a signed-in account holding this address
              // has made the contact its own, and erasing it would delete that subscription. The
              // public form never gets here. Only rows behind this one can still be pending.
              and(
                eq(newsletterOperations.status, "pending"),
                inArray(newsletterOperations.kind, ["unsubscribe", "erase"]),
                gt(newsletterOperations.seq, row.seq),
              ),
            ),
          ),
        );
      });
    });
  }

  /** Once a row of an account succeeds, its earlier given-up rows on that address are covered. */
  resolveCovered(row: Pick<ClaimedOperation, "address" | "seq" | "userId">) {
    return tryCatch(async () => {
      if (row.userId === null) return;
      await this.database
        .delete(newsletterOperations)
        .where(
          and(
            eq(newsletterOperations.userId, row.userId),
            eq(newsletterOperations.address, row.address),
            eq(newsletterOperations.status, "failed"),
            ne(newsletterOperations.kind, "erase"),
            lt(newsletterOperations.seq, row.seq),
          ),
        );
    });
  }

  /**
   * Claims the oldest due row that may run, or nothing. `FOR UPDATE SKIP LOCKED` sends each
   * runner to a different row. The second arm is the lease: a row claimed longer than `leaseMs`
   * ago was abandoned by a dead runner and is taken back, counted as a try.
   *
   * The due set must be a CTE. As a subquery beside the update the planner may re-run it per
   * row, each run stepping over the row the last one took; a locking CTE is evaluated once.
   */
  claimDue(leaseMs: number): Promise<Result<ClaimedOperation | null>> {
    return tryCatch(async () => {
      const claimed = await this.database.execute<ClaimedOperationRow>(sql`
        WITH picked AS (
          SELECT ${newsletterOperations.id}
          FROM ${newsletterOperations}
          WHERE ${newsletterOperations.status} = 'pending'
            AND ((${newsletterOperations.claimedAt} IS NULL
                  AND ${newsletterOperations.nextAttemptAt} <= ${databaseNow()})
                 OR ${newsletterOperations.claimedAt} <= ${databaseNow(-leaseMs)})
            AND ${this.nothingEarlier()}
          ORDER BY ${newsletterOperations.seq}
          LIMIT 1
          FOR UPDATE SKIP LOCKED
        )
        ${CLAIM_PICKED}
      `);
      return this.parseClaim(claimed);
    });
  }

  /**
   * For a request waiting on `ids`: the earliest of them and of the rows ahead of them that may
   * run, due or not, other than those it has run already.
   */
  claimAmong(
    ids: readonly string[],
    attempted: readonly string[],
    leaseMs: number,
  ): Promise<Result<ClaimedOperation | null>> {
    return tryCatch(async () => {
      const claimed = await this.database.execute<ClaimedOperationRow>(sql`
        WITH RECURSIVE ${this.closureOf(ids)},
        picked AS (
          SELECT ${newsletterOperations.id}
          FROM ${newsletterOperations}
          WHERE ${newsletterOperations.id} IN (SELECT id FROM closure)
            AND ${newsletterOperations.status} = 'pending'
            AND ${notInArray(newsletterOperations.id, [...attempted])}
            AND (${newsletterOperations.claimedAt} IS NULL
                 OR ${newsletterOperations.claimedAt} <= ${databaseNow(-leaseMs)})
            AND ${this.nothingEarlier()}
          ORDER BY ${newsletterOperations.seq}
          LIMIT 1
          FOR UPDATE SKIP LOCKED
        )
        ${CLAIM_PICKED}
      `);
      return this.parseClaim(claimed);
    });
  }

  /**
   * Among `ids` and the rows ahead of them: how many another runner holds now, and how many this
   * request could still run. Both zero means nothing changes before a retry comes due.
   */
  progressAmong(
    ids: readonly string[],
    attempted: readonly string[],
    leaseMs: number,
  ): Promise<Result<{ running: number; runnable: number }>> {
    return tryCatch(async () => {
      const [progress] = await this.database.execute<{ running: number; runnable: number }>(sql`
        WITH RECURSIVE ${this.closureOf(ids)}
        SELECT
          count(*) FILTER (
            WHERE ${newsletterOperations.claimedAt} > ${databaseNow(-leaseMs)}
          )::int AS running,
          count(*) FILTER (
            WHERE (${newsletterOperations.claimedAt} IS NULL
                   OR ${newsletterOperations.claimedAt} <= ${databaseNow(-leaseMs)})
              AND ${notInArray(newsletterOperations.id, [...attempted])}
              AND ${this.nothingEarlier()}
          )::int AS runnable
        FROM ${newsletterOperations}
        WHERE ${newsletterOperations.id} IN (SELECT id FROM closure)
          AND ${newsletterOperations.status} = 'pending'
      `);
      return { running: progress.running, runnable: progress.runnable };
    });
  }

  /** The rows that still exist among `ids`; a row that ran successfully is gone. */
  statesOf(ids: readonly string[]): Promise<Result<Map<string, OperationState>>> {
    return tryCatch(async () => {
      const rows = await this.database
        .select({
          id: newsletterOperations.id,
          status: newsletterOperations.status,
          result: newsletterOperations.result,
          lastError: newsletterOperations.lastError,
        })
        .from(newsletterOperations)
        .where(inArray(newsletterOperations.id, [...ids]));
      return new Map(
        rows.map(({ id, status, result, lastError }) => [
          id,
          { status: zOperationStatus.parse(status), result, lastError },
        ]),
      );
    });
  }

  /**
   * A request stops waiting: of its rows still pending, the ones nobody has claimed are deleted,
   * and the ones a runner holds are marked, so a failure ends them rather than a retry.
   */
  giveUp(ids: readonly string[]): Promise<Result<void>> {
    return tryCatch(() =>
      this.database.transaction(async (tx) => {
        const pending = await tx
          .select({ id: newsletterOperations.id, claimedAt: newsletterOperations.claimedAt })
          .from(newsletterOperations)
          .where(
            and(
              inArray(newsletterOperations.id, [...ids]),
              eq(newsletterOperations.status, "pending"),
            ),
          )
          .for("update");
        const unclaimed = pending.filter((row) => row.claimedAt === null).map((row) => row.id);
        const claimed = pending.filter((row) => row.claimedAt !== null).map((row) => row.id);
        await tx.delete(newsletterOperations).where(inArray(newsletterOperations.id, unclaimed));
        await tx
          .update(newsletterOperations)
          .set({ abandoned: true })
          .where(inArray(newsletterOperations.id, claimed));
      }),
    );
  }

  /** Reads what a finished subscribe accepted, and deletes it. Null when it is not done. */
  takeDone(id: string): Promise<Result<string | null>> {
    return tryCatch(async () => {
      const taken = await this.database
        .delete(newsletterOperations)
        .where(and(eq(newsletterOperations.id, id), eq(newsletterOperations.status, "done")))
        .returning({ result: newsletterOperations.result });
      return taken.length > 0 ? taken[0].result : null;
    });
  }

  /** Finished subscribes whose request did not come back for them. */
  sweepDone(keptMs: number): Promise<Result<void>> {
    return tryCatch(async () => {
      await this.database
        .delete(newsletterOperations)
        .where(
          and(
            eq(newsletterOperations.status, "done"),
            lte(newsletterOperations.updatedAt, databaseNow(-keptMs)),
          ),
        );
    });
  }

  /**
   * A move or a cleanup that left nothing of the account's at its address: the row finishes, and
   * the owed row the account kept there goes with it. So does a move's erasure of that address
   * queued behind it by the account's deletion, unless a later move of the account comes back to
   * the address: it would find whoever arrived there since, not the account's contact. A rename that landed on `landedOn` found no
   * member there, so other accounts' given-up and owed rows on it are stale, and would otherwise
   * unsubscribe or erase the contact that moved in. Their given-up erasures stay, as with a
   * subscribe's takeover.
   */
  finishLeavingNothing(
    claim: OperationClaim & Pick<ClaimedOperation, "kind" | "seq" | "address"> & { userId: string },
    landedOn: string | null,
  ): Promise<Result<boolean>> {
    return tryCatch(() =>
      this.database.transaction(async (tx) => {
        await this.lockAddresses(
          tx,
          landedOn === null ? [claim.address] : [claim.address, landedOn],
        );
        const finished = await tx
          .delete(newsletterOperations)
          .where(this.fence(claim))
          .returning({ id: newsletterOperations.id });
        if (finished.length === 0) return false;

        const back = alias(newsletterOperations, "back");
        await tx.delete(newsletterOperations).where(
          and(
            eq(newsletterOperations.userId, claim.userId),
            eq(newsletterOperations.address, claim.address),
            or(
              eq(newsletterOperations.status, "owed"),
              claim.kind === "move"
                ? and(
                    eq(newsletterOperations.status, "pending"),
                    eq(newsletterOperations.kind, "erase"),
                    gt(newsletterOperations.seq, claim.seq),
                    notExists(
                      tx
                        .select({ id: back.id })
                        .from(back)
                        .where(
                          and(
                            eq(back.userId, claim.userId),
                            eq(back.kind, "move"),
                            eq(back.status, "pending"),
                            eq(back.toAddress, claim.address),
                            gt(back.seq, claim.seq),
                          ),
                        ),
                    ),
                  )
                : undefined,
            ),
          ),
        );
        if (landedOn !== null) {
          await tx
            .delete(newsletterOperations)
            .where(
              and(
                eq(newsletterOperations.address, landedOn),
                this.otherThan(claim.userId),
                or(
                  eq(newsletterOperations.status, "owed"),
                  and(
                    eq(newsletterOperations.status, "failed"),
                    ne(newsletterOperations.kind, "erase"),
                  ),
                ),
              ),
            );
        }
        return true;
      }),
    );
  }

  /** The provider has done what the row asked, or there was nothing to do. */
  finish(claim: OperationClaim): Promise<Result<boolean>> {
    return tryCatch(async () => {
      const deleted = await this.database
        .delete(newsletterOperations)
        .where(this.fence(claim))
        .returning({ id: newsletterOperations.id });
      return deleted.length === 1;
    });
  }

  /**
   * A move or a cleanup that left the account's contact at its old address: kept as what the
   * account owes that address at deletion, once per account and address. Under a share lock on
   * the account, so a deletion either sees the row or has already closed the account, in which
   * case its erasure covers the address and the row goes.
   */
  markOwed(claim: OperationClaim & { userId: string; address: string }): Promise<Result<boolean>> {
    return tryCatch(() =>
      this.database.transaction(async (tx) => {
        const open =
          (await lockUserAccount(tx, claim.userId, "share")) &&
          (await this.addressOf(tx, claim.userId)) !== null;
        const owedAlready = await tx
          .select({ id: newsletterOperations.id })
          .from(newsletterOperations)
          .where(
            and(
              eq(newsletterOperations.userId, claim.userId),
              eq(newsletterOperations.address, claim.address),
              eq(newsletterOperations.status, "owed"),
            ),
          )
          .limit(1);
        const written =
          open && owedAlready.length === 0
            ? await tx
                .update(newsletterOperations)
                .set({ status: "owed", claimedAt: null, updatedAt: databaseNow() })
                .where(this.fence(claim))
                .returning({ id: newsletterOperations.id })
            : await tx
                .delete(newsletterOperations)
                .where(this.fence(claim))
                .returning({ id: newsletterOperations.id });
        return written.length === 1;
      }),
    );
  }

  /** A subscribe a request waits on keeps what the provider accepted until it reads it. */
  markDone(claim: OperationClaim, result: string): Promise<Result<boolean>> {
    return this.writeOutcome(claim, { status: "done", result });
  }

  /**
   * Back to `pending` and unclaimed, due `delayMs` from now by the database clock. A row its
   * request has given up on is left to `drop`.
   */
  markRetry(
    claim: OperationClaim,
    outcome: { attempts: number; delayMs: number; lastError: string },
  ): Promise<Result<boolean>> {
    return this.writeOutcome(
      claim,
      {
        attempts: outcome.attempts,
        nextAttemptAt: databaseNow(outcome.delayMs),
        lastError: outcome.lastError,
      },
      { unlessAbandoned: true },
    );
  }

  /** A row a request ran ahead of its schedule failed: its tries and its schedule stand. */
  release(claim: OperationClaim, lastError: string): Promise<Result<boolean>> {
    return this.writeOutcome(claim, { lastError }, { unlessAbandoned: true });
  }

  /** Terminal: the error stays on the row, with its address, for whatever resolves it. */
  markFailed(
    claim: OperationClaim,
    outcome: { attempts: number; lastError: string },
  ): Promise<Result<boolean>> {
    return this.writeOutcome(
      claim,
      { status: "failed", attempts: outcome.attempts, lastError: outcome.lastError },
      { unlessAbandoned: true },
    );
  }

  /** Ends a row its request has given up on, once its call has failed. */
  drop(claim: OperationClaim): Promise<Result<boolean>> {
    return tryCatch(async () => {
      const dropped = await this.database
        .delete(newsletterOperations)
        .where(and(this.fence(claim), eq(newsletterOperations.abandoned, true)))
        .returning({ id: newsletterOperations.id });
      return dropped.length === 1;
    });
  }

  /**
   * Fenced on the claim it belongs to, not on the id alone. A runner that stalled past the lease
   * has had its row taken back and run by somebody else; without the fence its late write would
   * land on a row somebody else now holds. `false` means the write landed on nothing.
   */
  private writeOutcome(
    claim: OperationClaim,
    values: Partial<Omit<typeof newsletterOperations.$inferInsert, "nextAttemptAt">> & {
      nextAttemptAt?: SQL;
    },
    { unlessAbandoned = false } = {},
  ): Promise<Result<boolean>> {
    return tryCatch(async () => {
      const written = await this.database
        .update(newsletterOperations)
        .set({ ...values, claimedAt: null, updatedAt: databaseNow() })
        .where(
          and(
            this.fence(claim),
            unlessAbandoned ? eq(newsletterOperations.abandoned, false) : undefined,
          ),
        )
        .returning({ id: newsletterOperations.id });
      return written.length === 1;
    });
  }

  private fence(claim: OperationClaim) {
    return and(
      eq(newsletterOperations.id, claim.id),
      eq(newsletterOperations.status, "pending"),
      eq(newsletterOperations.claimedAt, claim.claimedAt),
    );
  }

  /** Rows of a party other than `userId`; the public form has none, so all are others to it. */
  private otherThan(userId: string | null) {
    return userId === null
      ? undefined
      : or(isNull(newsletterOperations.userId), ne(newsletterOperations.userId, userId));
  }

  /**
   * No earlier row still to run shares an address with the row the claim looks at. A failed row
   * blocks nothing, and a claimed row is still pending, so a row never runs beside one on its
   * addresses. The outer statement reads `newsletter_operations` unaliased, which the columns
   * below refer to.
   */
  private nothingEarlier(): SQL {
    const earlier = alias(newsletterOperations, "earlier");
    return notExists(
      this.database
        .select({ id: earlier.id })
        .from(earlier)
        .where(
          and(
            eq(earlier.status, "pending"),
            lt(earlier.seq, newsletterOperations.seq),
            or(
              eq(earlier.address, newsletterOperations.address),
              eq(earlier.address, newsletterOperations.toAddress),
              eq(earlier.toAddress, newsletterOperations.address),
              eq(earlier.toAddress, newsletterOperations.toAddress),
            ),
          ),
        ),
    );
  }

  /**
   * The rows `ids` name and every pending row ahead of them on a shared address, transitively.
   * Recursive, which drizzle's builder has no form for.
   */
  private closureOf(ids: readonly string[]): SQL {
    const ahead = alias(newsletterOperations, "ahead");
    return sql`closure AS (
      SELECT ${newsletterOperations.id} AS id,
             ${newsletterOperations.seq} AS seq,
             ${newsletterOperations.address} AS address,
             ${newsletterOperations.toAddress} AS to_address
      FROM ${newsletterOperations}
      WHERE ${inArray(newsletterOperations.id, [...ids])}
        AND ${newsletterOperations.status} = 'pending'
      UNION
      SELECT ${ahead.id}, ${ahead.seq}, ${ahead.address}, ${ahead.toAddress}
      FROM ${newsletterOperations} AS ${ahead}
      JOIN closure
        ON ${ahead.seq} < closure.seq
       AND (${ahead.address} IN (closure.address, closure.to_address)
            OR ${ahead.toAddress} IN (closure.address, closure.to_address))
      WHERE ${ahead.status} = 'pending'
    )`;
  }

  private parseClaim(claimed: ClaimedOperationRow[]): ClaimedOperation | null {
    const row = claimed.at(0);
    return row
      ? {
          ...row,
          kind: zOperationKind.parse(row.kind),
          seq: Number(row.seq),
          claimedAt: new Date(row.claimedAt),
        }
      : null;
  }

  /** The old addresses the account's rows still to run or given up name, oldest first. */
  private async oldAddressesOf(
    tx: Transaction,
    userId: string,
    statuses: OperationStatus[] = CLEANED_UP_FOR,
  ): Promise<string[]> {
    const rows = await tx
      .select({ address: newsletterOperations.address })
      .from(newsletterOperations)
      .where(
        and(
          eq(newsletterOperations.userId, userId),
          inArray(newsletterOperations.status, statuses),
        ),
      )
      .orderBy(newsletterOperations.seq);
    return [...new Set(rows.map((row) => row.address))];
  }

  /**
   * Of `addresses`, read again under their locks: the ones the account's rows still name. A
   * signed-in subscribe somebody else has waiting on one cancels these if it succeeds.
   */
  private async stillOwn(
    tx: Transaction,
    userId: string,
    addresses: string[],
    statuses: OperationStatus[] = CLEANED_UP_FOR,
  ): Promise<string[]> {
    if (addresses.length === 0) return [];
    const named = new Set(await this.oldAddressesOf(tx, userId, statuses));
    return addresses.filter((address) => named.has(address));
  }

  /** Every writer locks the addresses it writes, in one order, through the migration's function. */
  private async lockAddresses(tx: Transaction, addresses: readonly string[]): Promise<void> {
    await tx.execute(sql`SELECT lock_newsletter_addresses(${sql.param([...addresses])}::text[])`);
  }

  // One statement per row: the order they are written in is the order they run in.
  private async insert(
    tx: Transaction,
    row: { kind: OperationKind; userId: string | null; address: string },
  ): Promise<string> {
    const [written] = await tx
      .insert(newsletterOperations)
      .values({ kind: row.kind, userId: row.userId, address: row.address.toLowerCase() })
      .returning({ id: newsletterOperations.id });
    return written.id;
  }
}
