import { Inject, Injectable } from "@nestjs/common";

import { zAssistantAnswer } from "@repo/api/domains/assistant/assistant.schema";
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
  assistantThreads,
  assistantTurns,
  count,
  desc,
  eq,
  exists,
  isLivingUser,
  isNotNull,
  isNull,
  lockUserAccount,
  sql,
} from "@repo/database";
import type { DatabaseInstance } from "@repo/database";

import { formatDates, formatDatesList } from "../../../common/utils/date-formatter";
import { AppError, tryCatch } from "../../../common/utils/fp-utils";
import type { Result } from "../../../common/utils/fp-utils";
import { toPage } from "../../../common/utils/pagination";

const summaryColumns = {
  id: assistantThreads.id,
  title: assistantThreads.title,
  lastUsedAt: assistantThreads.lastUsedAt,
};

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
  constructor(@Inject("DATABASE") private readonly database: DatabaseInstance) {}

  /** A thread and its first question appear together or not at all. */
  createWithFirstTurn(
    userId: string,
    first: { title: string; question: string; model: string },
  ): Promise<Result<{ threadId: string; turnId: string }>> {
    return tryCatch(() =>
      this.database.transaction(async (tx) => {
        // Account closure takes the same lock, so it either sweeps this thread or refuses it.
        if (!(await lockUserAccount(tx, userId)) || !(await isLivingUser(tx, userId))) {
          throw AppError.forbidden("This account is closed");
        }
        const [thread] = await tx
          .insert(assistantThreads)
          .values({ userId, title: first.title })
          .returning({ id: assistantThreads.id });
        const [turn] = await tx
          .insert(assistantTurns)
          .values({
            threadId: thread.id,
            position: 1,
            question: first.question,
            model: first.model,
          })
          .returning({ id: assistantTurns.id });
        return { threadId: thread.id, turnId: turn.id };
      }),
    );
  }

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
        .select(summaryColumns)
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
          turn: {
            id: assistantTurns.id,
            question: assistantTurns.question,
            state: assistantTurns.state,
            failureReason: assistantTurns.failureReason,
            answer: assistantTurns.answer,
            createdAt: assistantTurns.createdAt,
            finishedAt: assistantTurns.finishedAt,
          },
        })
        .from(assistantThreads)
        .innerJoin(assistantTurns, eq(assistantTurns.threadId, assistantThreads.id))
        .where(ownThread(id, userId))
        .orderBy(asc(assistantTurns.position));
      const thread = rows.at(0)?.thread;
      if (!thread) return null;

      return {
        id: thread.id,
        title: thread.title,
        lastUsedAt: thread.lastUsedAt.toISOString(),
        feedback: toFeedback(thread),
        turns: rows.map(({ turn }) => ({
          ...turn,
          answer: zAssistantAnswer.parse(turn.answer),
          createdAt: turn.createdAt.toISOString(),
          finishedAt: turn.finishedAt?.toISOString() ?? null,
        })),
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
        .returning(summaryColumns);
      const thread = renamed.at(0);
      return thread ? formatDates(thread) : null;
    });
  }

  delete(id: string, userId: string): Promise<Result<boolean>> {
    return tryCatch(async () => {
      const deleted = await this.database
        .delete(assistantThreads)
        .where(ownThread(id, userId))
        .returning({ id: assistantThreads.id });
      return deleted.length > 0;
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
