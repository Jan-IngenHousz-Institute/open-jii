import { Inject, Injectable } from "@nestjs/common";

import type {
  AssistantChangeProblem,
  AssistantChangeState,
  AssistantUndo,
} from "@repo/api/domains/assistant/assistant.schema";
import {
  agentCreateRequests,
  agentWrites,
  and,
  asc,
  assistantChanges,
  assistantThreads,
  assistantTurns,
  eq,
  getTableColumns,
  gt,
  gte,
  inArray,
  ne,
  or,
  sql,
} from "@repo/database";
import type { DatabaseInstance, SQL, SQLWrapper, Transaction } from "@repo/database";

import { ASSISTANT_CLIENT } from "../../../common/config/agent-requests";
import { AppError, tryCatch } from "../../../common/utils/fp-utils";
import type { Result } from "../../../common/utils/fp-utils";
import type { PositionedEvent } from "../answer-draft";
import { CHANGE_SECONDS } from "../change-rules";
import { holdOpenAccount } from "../hold-open-account";
import { currentRevision } from "./assistant-item.repository";
import { AssistantTurnRepository } from "./assistant-turn.repository";
import type { OwnTurn, TurnLease } from "./assistant-turn.repository";

/** How long a proposal can still be applied. */
export const PROPOSAL_HOURS = 24;
/** One day less than a write is kept, so that one deleted just now never counts as failed. */
const WRITE_DAYS = 89;

const SHORT_INPUT = 1_000;

type ChangeRow = typeof assistantChanges.$inferSelect;
export type NewChange = typeof assistantChanges.$inferInsert & { id: string };

/** A change with what else is known about it now. */
export interface StoredChange extends ChangeRow {
  threadId: string;
  userId: string;
  /** The revision its item has now. Null for one without, or that the researcher cannot see. */
  currentRevision: string | null;
  isTooOld: boolean;
}

export type SentChange = Pick<ChangeRow, "operation" | "input">;

/** A change without its values, which can be large. */
export interface ChangeSummary extends Omit<StoredChange, "input" | "before"> {
  /** Null when it is long. */
  shortInput: ChangeRow["input"] | null;
}

/** What an undo did to the item, or why it did nothing. */
export interface PutBack {
  refusal?: NonNullable<AssistantUndo["refusal"]>;
  /** Its new revision, if the item is again all that it was before the change. */
  revision?: string;
}

export interface OwnChange {
  threadId: string;
  changeId: string;
  userId: string;
}

export interface ChangeOutcome
  extends Partial<Pick<ChangeRow, "itemType" | "itemId" | "itemTitle" | "revisionAfter">> {
  state: AssistantChangeState;
  problem?: AssistantChangeProblem | null;
}

const isFresh = gt(
  assistantChanges.createdAt,
  sql`now() - make_interval(hours => ${PROPOSAL_HOURS})`,
);

// Written out, because the index on it is not used for a parameter.
const isWaiting = sql`${assistantChanges.state} = 'waiting'`;

/** A proposal that this researcher can still apply. */
const isOpen = (database: DatabaseInstance, userId: string) =>
  and(
    isWaiting,
    isFresh,
    sql`${assistantChanges.revisionBefore}::text IS NOT DISTINCT FROM ${currentRevision(database, userId)}`,
  );

/**
 * Whether a change in the thread waits for the researcher's yes. Without an id it is asked for each
 * thread of the query. Nested, because Drizzle drops the table names from an outer statement that
 * selects from one table.
 */
export const isWaitingForYes = (
  database: DatabaseInstance,
  userId: string,
  threadId: string | SQLWrapper = assistantThreads.id,
) =>
  sql<boolean>`${sql`EXISTS (
  SELECT 1 FROM ${assistantChanges}
  JOIN ${assistantTurns} ON ${assistantTurns.id} = ${assistantChanges.turnId}
  WHERE ${assistantTurns.threadId} = ${threadId} AND ${isOpen(database, userId)})`}`;

/** Only what became of the write counts, because the process that sent it can be gone. */
const stateOfWrite = sql<AssistantChangeState>`coalesce((
  SELECT CASE ${agentWrites.outcome}
    WHEN 'succeeded' THEN 'done' WHEN 'partial' THEN 'partial' WHEN 'failed' THEN 'failed'
    ELSE 'unknown' END
  FROM ${agentCreateRequests}
  JOIN ${agentWrites} ON ${agentWrites.id} = ${agentCreateRequests.writeId}
  WHERE ${agentCreateRequests.idempotencyKey} = ${assistantChanges.id}::text
    AND ${agentCreateRequests.operation} = ${assistantChanges.operation}
    AND ${agentCreateRequests.clientId} = ${ASSISTANT_CLIENT.id}
    AND ${agentCreateRequests.userId} = (
      SELECT ${assistantThreads.userId} FROM ${assistantThreads}
      JOIN ${assistantTurns} ON ${assistantTurns.threadId} = ${assistantThreads.id}
      WHERE ${assistantTurns.id} = ${assistantChanges.turnId})
), CASE WHEN ${assistantChanges.startedAt} < now() - make_interval(days => ${WRITE_DAYS})
  THEN 'unknown' ELSE 'failed' END)`;

const shortInput = sql<ChangeRow["input"] | null>`CASE
  WHEN length(${assistantChanges.input}::text) <= ${SHORT_INPUT} THEN ${assistantChanges.input} END`;

const { input, before, ...otherColumns } = getTableColumns(assistantChanges);
const summaryColumns = {
  ...otherColumns,
  threadId: assistantTurns.threadId,
  userId: assistantThreads.userId,
  isTooOld: sql<boolean>`NOT ${isFresh}`,
};

@Injectable()
export class AssistantChangeRepository {
  constructor(
    @Inject("DATABASE") private readonly database: DatabaseInstance,
    private readonly turns: AssistantTurnRepository,
  ) {}

  /**
   * Stores a change with its place in the answer, neither without the other. Null once the answer is
   * over. Refuses the second of two runs of one tool call, and everything once the account is closed.
   *
   * It takes the place of the `earlier` card that waited for the same change, so that is refused
   * too once the researcher has decided about it. A change that would run straight away waits when
   * they decided about one like it during this answer, which can have done what they asked for.
   */
  store(
    run: OwnTurn & TurnLease,
    change: NewChange,
    earlier: string | null,
    events: PositionedEvent[],
  ): Promise<Result<NewChange | null>> {
    return tryCatch(() =>
      this.database.transaction(async (tx) => {
        await holdOpenAccount(tx, run.userId);
        if (!(await this.turns.lockHeld(tx, run))) return null;
        const mustWait =
          change.state === "running" && (await this.isDecidedSince(tx, run, change.operation));
        const stored: NewChange = mustWait
          ? { ...change, state: "waiting", stopReason: "unchecked" }
          : change;
        const inserted = await tx
          .insert(assistantChanges)
          .values({ ...stored, startedAt: stored.state === "running" ? sql`now()` : null })
          .onConflictDoNothing()
          .returning({ id: assistantChanges.id });
        if (inserted.length === 0) throw AppError.conflict("This call already made its change");
        if (earlier) {
          const ended = await tx
            .update(assistantChanges)
            .set({ state: "expired", problem: "asked_again", finishedAt: sql`now()` })
            .where(and(eq(assistantChanges.id, earlier), isWaiting))
            .returning({ id: assistantChanges.id });
          if (ended.length === 0) throw AppError.conflict("The earlier card is decided");
        }
        await this.turns.append(tx, run.turnId, events);
        return stored;
      }),
    );
  }

  find({ threadId, changeId, userId }: OwnChange): Promise<Result<StoredChange | null>> {
    return tryCatch(async () => {
      const own = and(
        eq(assistantChanges.id, changeId),
        eq(assistantThreads.id, threadId),
        eq(assistantThreads.userId, userId),
      );
      const found = (await this.select(own, userId)).at(0);
      if (found?.state !== "running" && found?.state !== "unknown") return found ?? null;
      const isSettled = await this.settle(changeId);
      return isSettled ? ((await this.select(own, userId)).at(0) ?? null) : found;
    });
  }

  /** Every change of these turns of one researcher, in the order they were asked for. */
  ofTurns(turnIds: string[], userId: string): Promise<Result<ChangeSummary[]>> {
    return tryCatch(async () => {
      if (turnIds.length === 0) return [];
      const inTurns = inArray(assistantChanges.turnId, turnIds);
      const found = await this.summaries(inTurns, userId);
      const unsettled = found.filter(({ state }) => state === "running" || state === "unknown");
      for (const { id } of unsettled) await this.settle(id);
      return unsettled.length > 0 ? this.summaries(inTurns, userId) : found;
    });
  }

  /** Every change of the thread, and whether this one is the same. */
  inThread({ threadId, userId }: OwnTurn, { operation, input: asked }: SentChange) {
    // An edit made again carries another revision.
    const values = (sent: SQLWrapper) => sql`${sent} - 'expectedRevision'`;
    const isSame = sql<boolean>`(${assistantChanges.operation} = ${operation}
      AND ${values(assistantChanges.input)} = ${values(sql`${JSON.stringify(asked)}::jsonb`)})`;
    return tryCatch(() =>
      this.database
        .select({ ...this.columns(userId), shortInput, isSame })
        .from(assistantChanges)
        .innerJoin(assistantTurns, eq(assistantTurns.id, assistantChanges.turnId))
        .innerJoin(assistantThreads, eq(assistantThreads.id, assistantTurns.threadId))
        .where(and(eq(assistantThreads.id, threadId), eq(assistantThreads.userId, userId)))
        .orderBy(asc(assistantTurns.position), asc(assistantChanges.call))
        .then((rows) => rows),
    );
  }

  ofCall({ turnId, userId }: OwnTurn, call: number): Promise<Result<StoredChange | null>> {
    return tryCatch(async () => {
      const isCall = and(eq(assistantChanges.turnId, turnId), eq(assistantChanges.call, call));
      return (await this.select(isCall, userId)).at(0) ?? null;
    });
  }

  /**
   * The same change when the thread already proposes it, or when it was sent since this turn began,
   * by the turn itself or by a click on an earlier card.
   */
  same({ turnId, userId }: OwnTurn, operation: string, inputDigest: string) {
    return tryCatch(async () => {
      const turnBegan = this.database
        .select({ at: assistantTurns.createdAt })
        .from(assistantTurns)
        .where(eq(assistantTurns.id, turnId));
      const found = await this.select(
        and(
          eq(
            assistantThreads.id,
            this.database
              .select({ id: assistantTurns.threadId })
              .from(assistantTurns)
              .where(eq(assistantTurns.id, turnId)),
          ),
          eq(assistantChanges.operation, operation),
          eq(assistantChanges.inputDigest, inputDigest),
          or(
            isOpen(this.database, userId),
            and(
              gte(assistantChanges.startedAt, sql`(${turnBegan})`),
              inArray(assistantChanges.state, ["running", "done", "partial", "unknown"]),
            ),
          ),
        ),
        userId,
      );
      return found.at(-1) ?? null;
    });
  }

  /** Takes a proposal for the one click that may send it. */
  claim({ changeId, userId }: OwnChange, inputDigest: string): Promise<Result<boolean>> {
    return tryCatch(async () => {
      const claimed = await this.database
        .update(assistantChanges)
        .set({ state: "running", startedAt: sql`now()` })
        .where(
          and(
            eq(assistantChanges.id, changeId),
            eq(assistantChanges.inputDigest, inputDigest),
            isOpen(this.database, userId),
          ),
        )
        .returning({ id: assistantChanges.id });
      return claimed.length > 0;
    });
  }

  /** Makes a proposal of a change that was not sent, because the researcher wants to be asked now. */
  propose(changeId: string): Promise<Result<boolean>> {
    return tryCatch(async () => {
      const proposed = await this.database
        .update(assistantChanges)
        .set({ state: "waiting", startedAt: null })
        .where(and(eq(assistantChanges.id, changeId), eq(assistantChanges.state, "running")))
        .returning({ id: assistantChanges.id });
      return proposed.length > 0;
    });
  }

  reject({ changeId, userId }: OwnChange): Promise<Result<boolean>> {
    return tryCatch(async () => {
      const rejected = await this.database
        .update(assistantChanges)
        .set({ state: "rejected", finishedAt: sql`now()` })
        .where(and(eq(assistantChanges.id, changeId), isOpen(this.database, userId)))
        .returning({ id: assistantChanges.id });
      return rejected.length > 0;
    });
  }

  /**
   * Whether the change may still be sent. It stays so until the transaction ends, because whoever
   * gives the change up has to wait for its row.
   */
  async isRunning(tx: Transaction, changeId: string): Promise<boolean> {
    const running = await tx
      .select({ id: assistantChanges.id })
      .from(assistantChanges)
      .where(and(eq(assistantChanges.id, changeId), eq(assistantChanges.state, "running")))
      .for("share");
    return running.length > 0;
  }

  /** What became of the write by its own record, once the call that sent it is over. */
  outcome(changeId: string): Promise<Result<AssistantChangeState | null>> {
    return tryCatch(async () => {
      const rows = await this.database
        .select({ state: sql<AssistantChangeState>`${stateOfWrite}` })
        .from(assistantChanges)
        .where(eq(assistantChanges.id, changeId));
      return rows.at(0)?.state ?? null;
    });
  }

  finish(changeId: string, outcome: ChangeOutcome): Promise<Result<void>> {
    return tryCatch(async () => {
      await this.database
        .update(assistantChanges)
        .set({ ...outcome, finishedAt: sql`now()` })
        .where(
          and(
            eq(assistantChanges.id, changeId),
            inArray(assistantChanges.state, ["running", "unknown"]),
          ),
        );
    });
  }

  /**
   * Runs `putBack` and marks the change as undone, both or neither. Undos of one item go one after
   * another, so a second click finds the first one done.
   *
   * An undo gives the item the content it had before the change, under a new revision. Whatever
   * change led to that content can be undone from there.
   */
  undo(
    { id, itemId, revisionBefore }: Pick<ChangeRow, "id" | "revisionBefore"> & { itemId: string },
    putBack: (tx: Transaction, revisionAfter: string | null) => Promise<PutBack>,
  ): Promise<Result<AssistantUndo["refusal"]>> {
    return tryCatch(() =>
      this.database.transaction(async (tx) => {
        const { state, revisionAfter } = assistantChanges;
        const changes = await tx
          .select({ id: assistantChanges.id, state, revisionAfter })
          .from(assistantChanges)
          .where(eq(assistantChanges.itemId, itemId))
          .orderBy(asc(assistantChanges.id))
          .for("update");
        const change = changes.find((other) => other.id === id);
        if (change?.state === "undone") return null;
        if (change?.state !== "done") return "cannot_undo";

        const { refusal, revision } = await putBack(tx, change.revisionAfter);
        if (refusal) return refusal;
        await tx
          .update(assistantChanges)
          // It counts from now on, not from when the change was made or this transaction began.
          .set({ state: "undone", finishedAt: sql`clock_timestamp()` })
          .where(eq(assistantChanges.id, id));
        if (revision && revisionBefore) {
          await tx
            .update(assistantChanges)
            .set({ revisionAfter: revision })
            .where(
              and(
                eq(assistantChanges.itemId, itemId),
                eq(assistantChanges.revisionAfter, revisionBefore),
                eq(assistantChanges.state, "done"),
              ),
            );
        }
        return null;
      }),
    );
  }

  /** Whether the researcher decided about another such change of the thread since this turn began. */
  private async isDecidedSince(
    tx: Transaction,
    { threadId, turnId }: OwnTurn,
    operation: string,
  ): Promise<boolean> {
    const { startedAt, finishedAt, state } = assistantChanges;
    const ofThread = tx
      .select({ id: assistantTurns.id })
      .from(assistantTurns)
      .where(and(eq(assistantTurns.threadId, threadId), ne(assistantTurns.id, turnId)));
    const turnBegan = tx
      .select({ at: assistantTurns.createdAt })
      .from(assistantTurns)
      .where(eq(assistantTurns.id, turnId));
    // Locked, so that a decision under way is waited for.
    const others = await tx
      .select({
        state,
        isSince: sql<boolean | null>`greatest(${startedAt}, ${finishedAt}) >= (${turnBegan})`,
      })
      .from(assistantChanges)
      .where(
        and(eq(assistantChanges.operation, operation), inArray(assistantChanges.turnId, ofThread)),
      )
      .for("share");
    const isUndecided = ["waiting", "expired", "failed"];
    return others.some((other) => other.isSince && !isUndecided.includes(other.state));
  }

  private columns(userId: string) {
    return { ...summaryColumns, currentRevision: currentRevision(this.database, userId) };
  }

  private select(where: SQL | undefined, userId: string): Promise<StoredChange[]> {
    return this.database
      .select({ ...this.columns(userId), input, before })
      .from(assistantChanges)
      .innerJoin(assistantTurns, eq(assistantTurns.id, assistantChanges.turnId))
      .innerJoin(assistantThreads, eq(assistantThreads.id, assistantTurns.threadId))
      .where(where)
      .orderBy(asc(assistantTurns.position), asc(assistantChanges.call))
      .then((rows) => rows);
  }

  private summaries(where: SQL | undefined, userId: string): Promise<ChangeSummary[]> {
    return this.database
      .select({ ...this.columns(userId), shortInput })
      .from(assistantChanges)
      .innerJoin(assistantTurns, eq(assistantTurns.id, assistantChanges.turnId))
      .innerJoin(assistantThreads, eq(assistantThreads.id, assistantTurns.threadId))
      .where(where)
      .orderBy(asc(assistantTurns.position), asc(assistantChanges.call))
      .then((rows) => rows);
  }

  /** Ends a change whose process was gone before it stored the end. Whether that changed it. */
  private settle(changeId: string): Promise<boolean> {
    return this.database.transaction(async (tx) => {
      // The row first: its sender holds it while the write is recorded, and only a statement that
      // starts after that sees the record.
      const lost = await tx
        .select({ id: assistantChanges.id })
        .from(assistantChanges)
        .where(
          and(
            eq(assistantChanges.id, changeId),
            inArray(assistantChanges.state, ["running", "unknown"]),
            sql`${assistantChanges.startedAt} < now() - make_interval(secs => ${CHANGE_SECONDS})`,
          ),
        )
        .for("update");
      if (lost.length === 0) return false;
      const settled = await tx
        .update(assistantChanges)
        .set({
          state: stateOfWrite,
          // A saved edit moves the revision by exactly one. Only a flow gets any later number.
          revisionAfter: sql`CASE WHEN ${stateOfWrite} = 'done'
            AND ${assistantChanges.input} ? 'expectedRevision'
            AND ${assistantChanges.before} IS NOT NULL AND ${assistantChanges.itemType} <> 'flow'
            THEN ${assistantChanges.revisionBefore} + 1 END`,
          finishedAt: sql`now()`,
        })
        .where(
          and(eq(assistantChanges.id, changeId), sql`${stateOfWrite} <> ${assistantChanges.state}`),
        )
        .returning({ id: assistantChanges.id });
      return settled.length > 0;
    });
  }
}

/** The state a reader sees. A proposal expires without anyone writing that down. */
export function stateNow(
  change: Pick<
    StoredChange,
    "state" | "problem" | "isTooOld" | "revisionBefore" | "currentRevision"
  >,
): Pick<ChangeRow, "state" | "problem"> {
  const { state, problem, isTooOld, revisionBefore, currentRevision } = change;
  if (state !== "waiting") return { state, problem };
  if (revisionBefore && !currentRevision) return { state: "expired", problem: "no_access" };
  if (revisionBefore !== currentRevision) return { state: "expired", problem: "changed_since" };
  return isTooOld ? { state: "expired", problem: null } : { state, problem };
}
