import { Inject, Injectable, Logger } from "@nestjs/common";
import { z } from "zod";

import { withAssistantEvent } from "@repo/api/domains/assistant/assistant-answer";
import { zAssistantLogEvent } from "@repo/api/domains/assistant/assistant.schema";
import type {
  AssistantEnding,
  AssistantLogEvent,
  AssistantTurn,
  SendAssistantQuestionInput,
} from "@repo/api/domains/assistant/assistant.schema";
import {
  and,
  asc,
  assistantChanges,
  assistantDeletedThreads,
  assistantThreads,
  assistantTurnEvents,
  assistantTurns,
  assistantUsageDays,
  desc,
  eq,
  exists,
  gt,
  gte,
  inArray,
  isNull,
  lt,
  max,
  notInArray,
  or,
  sql,
} from "@repo/database";
import type { DatabaseInstance, DbOrTx, SQL, Transaction } from "@repo/database";

import { AppError, tryCatch } from "../../../common/utils/fp-utils";
import type { Result } from "../../../common/utils/fp-utils";
import type { PositionedEvent, TurnUsage } from "../answer-draft";
import type { AssistantEffort, AssistantModel } from "../assistant-models";
import { toAssistantTurn } from "../assistant-turn";
import type { StoredTurn } from "../assistant-turn";
import { holdOpenAccount } from "../hold-open-account";
import { INSTRUCTIONS_VERSION } from "../instructions";
import { threadNotFound } from "../thread-not-found";
import { nextUtcDay } from "../usage-day";

/** A runner that has not written for this long is taken for dead. */
export const LEASE_SECONDS = 20;

const LOG_RETENTION_DAYS = 1;
const HISTORY_TURNS = 50;

const today = sql`(now() AT TIME ZONE 'UTC')::date`;
const leaseEnd = sql`now() + make_interval(secs => ${LEASE_SECONDS})`;
const isRunning = eq(assistantTurns.state, "running");
const hasExpired = and(isRunning, lt(assistantTurns.leaseExpiresAt, sql`now()`));

const STOPPED: AssistantEnding = { state: "stopped", failureReason: null };
const INTERRUPTED: AssistantEnding = { state: "failed", failureReason: "interrupted" };

export interface AnswerSettings {
  isPaused: boolean;
  model: AssistantModel;
  effort: AssistantEffort;
  dailyQuestions: number;
}

/** The one runner that may write to a turn. */
export interface TurnLease {
  turnId: string;
  leaseId: string;
}

/** A turn id alone says nothing: once its thread is deleted, someone else can use it again. */
export interface OwnTurn {
  threadId: string;
  turnId: string;
  userId: string;
}

const zPolledRow = z.object({
  reader: z.number(),
  state: z.string().nullable(),
  isExpired: z.boolean(),
  position: z.number().nullable(),
  event: z.unknown(),
});

export interface PolledTurn {
  /** Over when the turn has ended or is gone, so no more events will come. */
  state: "running" | "expired" | "over";
  events: { position: number; event: AssistantLogEvent | null }[];
}

@Injectable()
export class AssistantTurnRepository {
  private readonly logger = new Logger(AssistantTurnRepository.name);

  constructor(@Inject("DATABASE") private readonly database: DatabaseInstance) {}

  /**
   * Starts a turn, and its thread when there is none, or finds the one an earlier send with the
   * same turn id started. Refuses with a reason code.
   */
  claim(
    userId: string,
    { id: threadId, turnId, question, page }: SendAssistantQuestionInput,
    title: string,
    settings: AnswerSettings,
    leaseId: string,
  ): Promise<Result<{ turn: AssistantTurn; isNew: boolean }>> {
    return tryCatch(() =>
      this.database.transaction(async (tx) => {
        await holdOpenAccount(tx, userId);
        await tx
          .insert(assistantThreads)
          .values({ id: threadId, userId, title })
          .onConflictDoNothing();
        // Held to the end, so sends in one thread go one after another.
        const threads = await tx
          .select({ userId: assistantThreads.userId })
          .from(assistantThreads)
          .where(eq(assistantThreads.id, threadId))
          .for("update");
        if (threads.at(0)?.userId !== userId) throw threadNotFound();
        // Read only now, because the insert waited for a delete that was still under way.
        const deleted = await tx
          .select({ threadId: assistantDeletedThreads.threadId })
          .from(assistantDeletedThreads)
          .where(eq(assistantDeletedThreads.threadId, threadId));
        if (deleted.length > 0) throw threadNotFound();

        const asked = (
          await tx.select().from(assistantTurns).where(eq(assistantTurns.id, turnId))
        ).at(0);
        if (asked) {
          const turn = toAssistantTurn(asked);
          const isSame =
            asked.threadId === threadId &&
            turn.question === question &&
            turn.page?.type === page?.type &&
            turn.page?.id === page?.id;
          if (!isSame) throw AppError.conflict("This turn already holds another question");
          return { turn, isNew: false };
        }

        if (settings.isPaused) {
          throw AppError.reason("Answers are paused", "ASSISTANT_PAUSED", {}, 409);
        }
        const running = await tx
          .select({ id: assistantTurns.id })
          .from(assistantTurns)
          .where(and(eq(assistantTurns.threadId, threadId), isRunning));
        if (running.length > 0) {
          throw AppError.reason(
            "Another answer is running in this thread",
            "ASSISTANT_ANSWER_RUNNING",
            {},
            409,
          );
        }
        await this.reserveQuestion(tx, userId, settings.dailyQuestions);

        const [{ last }] = await tx
          .select({ last: max(assistantTurns.position) })
          .from(assistantTurns)
          .where(eq(assistantTurns.threadId, threadId));
        const [turn] = await tx
          .insert(assistantTurns)
          .values({
            id: turnId,
            threadId,
            position: (last ?? 0) + 1,
            question,
            pageType: page?.type,
            pageId: page?.id,
            model: settings.model,
            effort: settings.effort,
            instructionsVersion: INSTRUCTIONS_VERSION,
            leaseId,
            leaseExpiresAt: leaseEnd,
          })
          .returning();
        await tx
          .update(assistantThreads)
          .set({ lastUsedAt: sql`now()` })
          .where(eq(assistantThreads.id, threadId));
        return { turn: toAssistantTurn(turn), isNew: true };
      }),
    );
  }

  /** Whether an earlier send started this turn. */
  wasSent(asked: OwnTurn): Promise<Result<boolean>> {
    return tryCatch(async () => {
      const turns = await this.database
        .select({ id: assistantTurns.id })
        .from(assistantTurns)
        .where(this.isOwn(asked));
      return turns.length > 0;
    });
  }

  /**
   * The thread's earlier turns that can inform an answer, newest first. A failed one can when it
   * changed something. None once the runner has lost its turn, because the thread may be someone
   * else's by then.
   */
  history(run: OwnTurn & TurnLease): Promise<Result<AssistantTurn[]>> {
    return tryCatch(async () => {
      const turns = await this.database
        .select()
        .from(assistantTurns)
        .where(
          and(
            eq(assistantTurns.threadId, run.threadId),
            this.ownedBy(run.userId),
            or(
              inArray(assistantTurns.state, ["succeeded", "stopped"]),
              and(
                eq(assistantTurns.state, "failed"),
                exists(
                  this.database
                    .select({ id: assistantChanges.id })
                    .from(assistantChanges)
                    .where(eq(assistantChanges.turnId, assistantTurns.id)),
                ),
              ),
            ),
            exists(
              this.database
                .select({ id: assistantTurns.id })
                .from(assistantTurns)
                .where(this.heldBy(run)),
            ),
          ),
        )
        .orderBy(desc(assistantTurns.position))
        .limit(HISTORY_TURNS);
      return turns.map(toAssistantTurn);
    });
  }

  /** What the researcher wrote in the thread, oldest first, also when no answer came of it. */
  questions({ threadId, userId }: OwnTurn) {
    const { question, pageId, createdAt } = assistantTurns;
    return tryCatch(async () => {
      const newest = await this.database
        .select({ question, pageId, createdAt })
        .from(assistantTurns)
        .where(and(eq(assistantTurns.threadId, threadId), this.ownedBy(userId)))
        .orderBy(desc(assistantTurns.position))
        .limit(HISTORY_TURNS);
      return newest.toReversed();
    });
  }

  /** Whether the runner may still act for this turn. */
  async isHeld(db: DbOrTx, lease: TurnLease): Promise<boolean> {
    const held = await db
      .select({ id: assistantTurns.id })
      .from(assistantTurns)
      .where(this.heldBy(lease));
    return held.length > 0;
  }

  /** Writes what the runner has so far and renews its lease. False once the turn is not its own. */
  record(lease: TurnLease, events: PositionedEvent[], usage: TurnUsage): Promise<Result<boolean>> {
    return tryCatch(() =>
      this.database.transaction(async (tx) => {
        const own = await tx
          .update(assistantTurns)
          .set({ ...usage, leaseExpiresAt: leaseEnd })
          .where(this.heldBy(lease))
          .returning({ id: assistantTurns.id });
        if (own.length === 0) return false;
        await this.append(tx, lease.turnId, events);
        return true;
      }),
    );
  }

  /**
   * Whether the turn is still the runner's, held to the end of the caller's transaction. Locks the
   * thread first, as everyone else does.
   */
  async lockHeld(tx: Transaction, { threadId, ...lease }: OwnTurn & TurnLease): Promise<boolean> {
    await tx
      .select({ id: assistantThreads.id })
      .from(assistantThreads)
      .where(eq(assistantThreads.id, threadId))
      .for("key share");
    const own = await tx
      .select({ id: assistantTurns.id })
      .from(assistantTurns)
      .where(this.heldBy(lease))
      .for("update");
    return own.length > 0;
  }

  /** Ends the runner's own turn. False once the turn is not its own. */
  finish(
    lease: TurnLease,
    events: PositionedEvent[],
    usage: TurnUsage,
    ending: AssistantEnding,
  ): Promise<Result<boolean>> {
    return tryCatch(async () => {
      const ended = await this.database.transaction(async (tx) => {
        const own = await tx
          .select({ id: assistantTurns.id })
          .from(assistantTurns)
          .where(this.heldBy(lease))
          .for("update");
        if (own.length === 0) return [];
        await this.append(tx, lease.turnId, events);
        return [await this.close(tx, lease.turnId, ending, usage)];
      });
      this.logEnded(ended);
      return ended.length > 0;
    });
  }

  /** Ends a running turn with the text so far. A finished one stays as it is. */
  stop(asked: OwnTurn): Promise<Result<AssistantTurn | null>> {
    return tryCatch(async () => {
      const { turn, ended } = await this.database.transaction(async (tx) => {
        const turns = await tx.select().from(assistantTurns).where(this.isOwn(asked)).for("update");
        const turn = turns.at(0);
        if (turn?.state !== "running") return { turn, ended: [] };
        const stopped = await this.close(tx, turn.id, STOPPED);
        return { turn: stopped, ended: [stopped] };
      });
      this.logEnded(ended);
      return turn ? toAssistantTurn(turn) : null;
    });
  }

  /** Ends a turn whose runner died, so the thread is free again. */
  closeExpired({ threadId, userId }: Omit<OwnTurn, "turnId">): Promise<Result<void>> {
    return tryCatch(async () => {
      const ended = await this.database.transaction((tx) =>
        this.closeRunningIn(tx, threadId, INTERRUPTED, and(hasExpired, this.ownedBy(userId))),
      );
      this.logEnded(ended);
    });
  }

  /**
   * One line for each answer that ended. Call it once that is committed. Metric filters match on the
   * message and the names of the fields.
   */
  logEnded(turns: StoredTurn[]): void {
    for (const { id: turnId, state, failureReason } of turns) {
      this.logger.log({ msg: "Answer ended", turnId, state, failureReason });
    }
  }

  /** The turn for a reader, and the last position in its log, which is null without a log. */
  findToWatch(
    asked: OwnTurn,
  ): Promise<Result<{ turn: AssistantTurn; lastPosition: number | null } | null>> {
    return tryCatch(async () => {
      const lastPosition = this.database
        .select({ last: max(assistantTurnEvents.position) })
        .from(assistantTurnEvents)
        .where(eq(assistantTurnEvents.turnId, assistantTurns.id));
      const rows = await this.database
        .select({ turn: assistantTurns, lastPosition: sql<number | null>`${lastPosition}` })
        .from(assistantTurns)
        .where(this.isOwn(asked));
      const found = rows.at(0);
      return found ? { turn: toAssistantTurn(found.turn), lastPosition: found.lastPosition } : null;
    });
  }

  /** What each reader has not seen yet, in the order of `readers`, with one statement for all. */
  poll(readers: (OwnTurn & { after: number })[]): Promise<Result<PolledTurn[]>> {
    return tryCatch(async () => {
      const asked = readers.map((reader, index) => {
        const { threadId, turnId, userId, after } = reader;
        return { reader: index, threadId, turnId, userId, after };
      });
      // The subselect with its own order is what lets the index skip the events a reader has.
      const rows = await this.database.execute(sql`
        SELECT r.reader, t.state, e.position, e.event,
          coalesce(t.state = 'running' AND t.lease_expires_at < now(), false) AS "isExpired"
        FROM jsonb_to_recordset(${JSON.stringify(asked)}::jsonb)
          AS r(reader int, "threadId" uuid, "turnId" uuid, "userId" uuid, after int)
        LEFT JOIN (
          ${assistantTurns} t JOIN ${assistantThreads} owned ON owned.id = t.thread_id
        ) ON t.id = r."turnId" AND t.thread_id = r."threadId" AND owned.user_id = r."userId"
        LEFT JOIN LATERAL (
          SELECT position, event FROM ${assistantTurnEvents}
          WHERE turn_id = t.id AND position > r.after
          ORDER BY position
        ) e ON true
        ORDER BY r.reader, e.position
      `);
      const polled: PolledTurn[] = readers.map(() => ({ state: "over", events: [] }));
      for (const row of z.array(zPolledRow).parse([...rows])) {
        const turn = polled[row.reader];
        if (row.state === "running") turn.state = row.isExpired ? "expired" : "running";
        if (row.position !== null) {
          // A newer task can write a kind of event this one does not know.
          const event = zAssistantLogEvent.safeParse(row.event);
          turn.events.push({ position: row.position, event: event.data ?? null });
        }
      }
      return polled;
    });
  }

  questionsToday(userId: string): Promise<Result<number>> {
    return tryCatch(async () => {
      const days = await this.database
        .select({ questions: assistantUsageDays.questions })
        .from(assistantUsageDays)
        .where(and(eq(assistantUsageDays.userId, userId), eq(assistantUsageDays.day, today)));
      return days.at(0)?.questions ?? 0;
    });
  }

  /** Removes the logs nobody can still be following. The answers stay with their turns. */
  purgeLogs(): Promise<Result<void>> {
    return tryCatch(async () => {
      // Asks which turns to keep, because those are few. The others are every turn ever asked.
      await this.database.delete(assistantTurnEvents).where(
        notInArray(
          assistantTurnEvents.turnId,
          this.database
            .select({ id: assistantTurns.id })
            .from(assistantTurns)
            .where(
              or(
                isNull(assistantTurns.finishedAt),
                gte(
                  assistantTurns.finishedAt,
                  sql`now() - make_interval(days => ${LOG_RETENTION_DAYS})`,
                ),
              ),
            ),
        ),
      );
    });
  }

  /**
   * `now()` is when the transaction began, so a write that waited for the row can come after the
   * lease ran out. That is harmless: had anyone closed the turn meanwhile, it would not be running.
   */
  private heldBy({ turnId, leaseId }: TurnLease): SQL | undefined {
    return and(
      eq(assistantTurns.id, turnId),
      isRunning,
      eq(assistantTurns.leaseId, leaseId),
      gt(assistantTurns.leaseExpiresAt, sql`now()`),
    );
  }

  private isOwn({ threadId, turnId, userId }: OwnTurn): SQL | undefined {
    return and(
      eq(assistantTurns.id, turnId),
      eq(assistantTurns.threadId, threadId),
      this.ownedBy(userId),
    );
  }

  private ownedBy(userId: string): SQL {
    return exists(
      this.database
        .select({ id: assistantThreads.id })
        .from(assistantThreads)
        .where(
          and(
            eq(assistantThreads.id, assistantTurns.threadId),
            eq(assistantThreads.userId, userId),
          ),
        ),
    );
  }

  private async reserveQuestion(tx: Transaction, userId: string, limit: number): Promise<void> {
    const reserved = await tx
      .insert(assistantUsageDays)
      .values({ userId, day: today, questions: 1 })
      .onConflictDoUpdate({
        target: [assistantUsageDays.userId, assistantUsageDays.day],
        set: { questions: sql`${assistantUsageDays.questions} + 1` },
        setWhere: lt(assistantUsageDays.questions, limit),
      })
      .returning({ questions: assistantUsageDays.questions });
    if (reserved.length === 0) {
      throw AppError.reason(
        "No questions left today",
        "ASSISTANT_DAILY_LIMIT",
        { limit, resetsAt: nextUtcDay().toISOString() },
        429,
      );
    }
  }

  /** Within a transaction that holds the turn. */
  async append(tx: Transaction, turnId: string, events: PositionedEvent[]): Promise<void> {
    if (events.length === 0) return;
    await tx
      .insert(assistantTurnEvents)
      .values(events.map((event) => ({ turnId, ...event })))
      .onConflictDoNothing();
  }

  /** Ends the thread's running turn within the caller's transaction, and gives the turns it ended. */
  async closeRunningIn(
    tx: Transaction,
    threadId: string,
    ending: AssistantEnding = STOPPED,
    onlyIf?: SQL,
  ): Promise<StoredTurn[]> {
    const turns = await tx
      .select({ id: assistantTurns.id })
      .from(assistantTurns)
      .where(and(eq(assistantTurns.threadId, threadId), isRunning, onlyIf))
      .for("update");
    const ended: StoredTurn[] = [];
    for (const { id } of turns) ended.push(await this.close(tx, id, ending));
    return ended;
  }

  /**
   * Ends a turn from its log, whoever ends it. The caller has locked the turn's row but not changed
   * it: a second update in one transaction also locks the thread, which a delete may be holding
   * while it waits for the turn.
   */
  private async close(
    tx: Transaction,
    turnId: string,
    ending: AssistantEnding,
    usage?: TurnUsage,
  ): Promise<StoredTurn> {
    const log = await tx
      .select({ position: assistantTurnEvents.position, event: assistantTurnEvents.event })
      .from(assistantTurnEvents)
      .where(eq(assistantTurnEvents.turnId, turnId))
      .orderBy(asc(assistantTurnEvents.position));
    const answer = log
      .flatMap(({ event }) => zAssistantLogEvent.safeParse(event).data ?? [])
      .reduce(withAssistantEvent, []);

    await this.append(tx, turnId, [
      { position: (log.at(-1)?.position ?? 0) + 1, event: { type: "end", ...ending } },
    ]);
    const [turn] = await tx
      .update(assistantTurns)
      .set({
        ...usage,
        ...ending,
        answer,
        finishedAt: sql`now()`,
        leaseId: null,
        leaseExpiresAt: null,
      })
      .where(eq(assistantTurns.id, turnId))
      .returning();

    // A question that brought no text because of a failure is given back.
    const hasText = answer.some(({ type }) => type === "text");
    const refund = ending.state === "failed" && !hasText ? 1 : 0;
    await tx
      .update(assistantUsageDays)
      .set({
        questions: sql`${assistantUsageDays.questions} - ${refund}`,
        inputTokens: sql`${assistantUsageDays.inputTokens} + ${turn.inputTokens}`,
        cachedInputTokens: sql`${assistantUsageDays.cachedInputTokens} + ${turn.cachedInputTokens}`,
        outputTokens: sql`${assistantUsageDays.outputTokens} + ${turn.outputTokens}`,
        costMicroUsd: sql`${assistantUsageDays.costMicroUsd} + ${turn.costMicroUsd}`,
      })
      .where(
        and(
          eq(
            assistantUsageDays.userId,
            tx
              .select({ userId: assistantThreads.userId })
              .from(assistantThreads)
              .where(eq(assistantThreads.id, turn.threadId)),
          ),
          eq(
            assistantUsageDays.day,
            sql`(${turn.createdAt.toISOString()}::timestamptz AT TIME ZONE 'UTC')::date`,
          ),
        ),
      );
    return turn;
  }
}
