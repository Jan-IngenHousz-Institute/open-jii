import { Inject, Injectable } from "@nestjs/common";

import type {
  AssistantFeedback,
  AssistantThread,
  AssistantThreadSummary,
  RecordAssistantFeedbackInput,
} from "@repo/api/domains/assistant/assistant.schema";
import { DEFAULT_PAGE_SIZE } from "@repo/api/shared/listing";
import type { PaginatedList, PaginationQuery } from "@repo/api/shared/listing";
import {
  and,
  asc,
  assistantDeletedThreads,
  assistantThreads,
  assistantTurns,
  count,
  desc,
  eq,
  exists,
  isNotNull,
  isNull,
  lt,
  sql,
} from "@repo/database";
import type { DatabaseInstance } from "@repo/database";

import { formatDates, formatDatesList } from "../../../common/utils/date-formatter";
import { tryCatch } from "../../../common/utils/fp-utils";
import type { Result } from "../../../common/utils/fp-utils";
import { toPage } from "../../../common/utils/pagination";
import { toAssistantTurn } from "../assistant-turn";
import { isWaitingForYes } from "./assistant-change.repository";
import { AssistantTurnRepository } from "./assistant-turn.repository";

// Nested, because Drizzle drops the table names from an outer statement that selects from one table.
const didLastAnswerFail = sql<boolean>`${sql`coalesce((
  SELECT ${assistantTurns.state} = 'failed' FROM ${assistantTurns}
  WHERE ${assistantTurns.threadId} = ${assistantThreads.id}
  ORDER BY ${assistantTurns.position} DESC LIMIT 1), false)`}`;

const summaryColumns = (database: DatabaseInstance, userId: string) => ({
  id: assistantThreads.id,
  title: assistantThreads.title,
  lastUsedAt: assistantThreads.lastUsedAt,
  isWaitingForYes: isWaitingForYes(database, userId),
  didLastAnswerFail,
});

const ownThread = (id: string, userId: string) =>
  and(eq(assistantThreads.id, id), eq(assistantThreads.userId, userId));

function toFeedback(thread: typeof assistantThreads.$inferSelect): AssistantFeedback | null {
  if (!thread.feedback || !thread.feedbackAt) return null;
  return {
    answer: thread.feedback,
    improvement: thread.feedbackImprovement,
    answeredAt: thread.feedbackAt.toISOString(),
  };
}

@Injectable()
export class AssistantThreadRepository {
  constructor(
    @Inject("DATABASE") private readonly database: DatabaseInstance,
    private readonly turns: AssistantTurnRepository,
  ) {}

  list(
    userId: string,
    { page = 1, pageSize = DEFAULT_PAGE_SIZE }: PaginationQuery,
  ): Promise<Result<PaginatedList<AssistantThreadSummary>>> {
    return tryCatch(async () => {
      const where = eq(assistantThreads.userId, userId);
      const [{ totalCount }] = await this.database
        .select({ totalCount: count() })
        .from(assistantThreads)
        .where(where);
      const items = await this.database
        .select(summaryColumns(this.database, userId))
        .from(assistantThreads)
        .where(where)
        .orderBy(desc(assistantThreads.lastUsedAt), desc(assistantThreads.id))
        .limit(pageSize)
        .offset((page - 1) * pageSize);
      return toPage({ items, totalCount }, page, pageSize, formatDatesList);
    });
  }

  findWithTurns(id: string, userId: string): Promise<Result<AssistantThread | null>> {
    return tryCatch(async () => {
      // One statement, so a delete in between cannot leave a thread without its turns.
      const rows = await this.database
        .select({
          thread: assistantThreads,
          turn: assistantTurns,
          // With the id, so it is asked once and not for every turn.
          isWaitingForYes: isWaitingForYes(this.database, userId, id),
        })
        .from(assistantThreads)
        .innerJoin(assistantTurns, eq(assistantTurns.threadId, assistantThreads.id))
        .where(ownThread(id, userId))
        .orderBy(asc(assistantTurns.position));
      const last = rows.at(-1);
      if (!last) return null;
      const { thread } = last;

      return {
        id: thread.id,
        title: thread.title,
        lastUsedAt: thread.lastUsedAt.toISOString(),
        isWaitingForYes: last.isWaitingForYes,
        didLastAnswerFail: last.turn.state === "failed",
        feedback: toFeedback(thread),
        turns: rows.map(({ turn }) => toAssistantTurn(turn)),
      };
    });
  }

  rename(
    id: string,
    userId: string,
    title: string,
  ): Promise<Result<AssistantThreadSummary | null>> {
    return tryCatch(async () => {
      const renamed = await this.database
        .update(assistantThreads)
        .set({ title })
        .where(ownThread(id, userId))
        .returning(summaryColumns(this.database, userId));
      const thread = renamed.at(0);
      return thread ? formatDates(thread) : null;
    });
  }

  delete(id: string, userId: string): Promise<Result<boolean>> {
    return tryCatch(async () => {
      const ended = await this.database.transaction(async (tx) => {
        const threads = await tx
          .select({ id: assistantThreads.id })
          .from(assistantThreads)
          .where(ownThread(id, userId))
          .for("update");
        if (threads.length === 0) return null;
        // Stopped first, so what it used is still charged to the day.
        const stopped = await this.turns.closeRunningIn(tx, id);
        await tx.delete(assistantThreads).where(eq(assistantThreads.id, id));
        await tx.insert(assistantDeletedThreads).values({ threadId: id });
        return stopped;
      });
      this.turns.logEnded(ended ?? []);
      return ended !== null;
    });
  }

  /** Forgets the deleted threads that no late send can still bring back. */
  purgeDeleted(): Promise<Result<void>> {
    return tryCatch(async () => {
      await this.database
        .delete(assistantDeletedThreads)
        .where(lt(assistantDeletedThreads.deletedAt, sql`now() - interval '1 day'`));
    });
  }

  /**
   * Stores the first answer only, in one statement so two tabs cannot both store one, then reads
   * what is there. `feedback` stays null while the thread has no finished turn.
   */
  recordFeedback(
    userId: string,
    { id, answer, improvement }: RecordAssistantFeedbackInput,
  ): Promise<Result<{ feedback: AssistantFeedback | null } | null>> {
    return tryCatch(async () => {
      await this.database
        .update(assistantThreads)
        .set({ feedback: answer, feedbackImprovement: improvement ?? null, feedbackAt: sql`now()` })
        .where(
          and(
            ownThread(id, userId),
            isNull(assistantThreads.feedback),
            exists(
              this.database
                .select({ id: assistantTurns.id })
                .from(assistantTurns)
                .where(
                  and(
                    eq(assistantTurns.threadId, assistantThreads.id),
                    isNotNull(assistantTurns.finishedAt),
                  ),
                ),
            ),
          ),
        );
      const threads = await this.database
        .select()
        .from(assistantThreads)
        .where(ownThread(id, userId));
      const thread = threads.at(0);
      return thread ? { feedback: toFeedback(thread) } : null;
    });
  }
}
