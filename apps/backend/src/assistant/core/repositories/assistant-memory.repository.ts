import { Inject, Injectable } from "@nestjs/common";

import type {
  AssistantMemory,
  AssistantMemoryKind,
  AssistantMemoryPart,
} from "@repo/api/domains/assistant/assistant.schema";
import {
  and,
  asc,
  assistantMemories,
  assistantPreferences,
  assistantThreads,
  assistantTurns,
  desc,
  eq,
  exists,
  gt,
  isLivingUser,
  lockUserAccount,
  sql,
} from "@repo/database";
import type { DatabaseInstance, SQL, Transaction } from "@repo/database";

import { AppError, tryCatch } from "../../../common/utils/fp-utils";
import type { Result } from "../../../common/utils/fp-utils";
import type { PositionedEvent } from "../answer-draft";
import { saysTheSame } from "../memory-words";
import { AssistantTurnRepository } from "./assistant-turn.repository";
import type { OwnTurn, TurnLease } from "./assistant-turn.repository";

export const MEMORIES_MAX = 100;

const itemColumns = {
  id: assistantMemories.id,
  kind: assistantMemories.kind,
  text: assistantMemories.text,
};

export interface MemoryItem {
  id: string;
  kind: AssistantMemoryKind;
  text: string;
}

/** `id` is the item that goes. */
export type MemoryChange =
  | { action: "add"; kind: AssistantMemoryKind; text: string }
  | { action: "replace"; id: string; kind: AssistantMemoryKind; text: string }
  | { action: "remove"; id: string };

@Injectable()
export class AssistantMemoryRepository {
  constructor(
    @Inject("DATABASE") private readonly database: DatabaseInstance,
    private readonly turns: AssistantTurnRepository,
  ) {}

  list(userId: string): Promise<Result<AssistantMemory[]>> {
    return tryCatch(async () => {
      const rows = await this.database
        .select({
          ...itemColumns,
          createdAt: assistantMemories.createdAt,
          thread: { id: assistantThreads.id, title: assistantThreads.title },
        })
        .from(assistantMemories)
        .leftJoin(assistantThreads, eq(assistantThreads.id, assistantMemories.threadId))
        .where(eq(assistantMemories.userId, userId))
        .orderBy(desc(assistantMemories.createdAt), desc(assistantMemories.id));
      return rows.map((row) => ({ ...row, createdAt: row.createdAt.toISOString() }));
    });
  }

  /** What an answer starts with, oldest first. */
  findForAnswer(userId: string): Promise<Result<MemoryItem[]>> {
    return tryCatch(() => this.itemsOf(this.database, userId));
  }

  /**
   * Makes the change and stores it in the turn's log at once, so neither is there without the other.
   * `eventsFor` gives everything the log does not have yet, with the change last. Refuses with a
   * message the model can work with, or as forbidden when the account or the session has ended.
   */
  change(
    run: OwnTurn & TurnLease,
    change: MemoryChange,
    eventsFor: (part: AssistantMemoryPart) => PositionedEvent[],
    holdSession: (tx: Transaction) => Promise<boolean>,
  ): Promise<Result<AssistantMemoryPart>> {
    return tryCatch(() =>
      this.database.transaction(async (tx) => {
        await this.lockAccount(tx, run.userId);
        if (!(await holdSession(tx))) throw AppError.forbidden("The session has ended");
        if (!(await this.turns.lockHeld(tx, run))) {
          throw AppError.conflict("This answer has ended, so nothing was saved.");
        }
        await this.refuseAfterDelete(tx, run);

        const items = await this.itemsOf(tx, run.userId);
        const part = await this.apply(tx, run, change, items);
        await this.turns.append(tx, run.turnId, eventsFor(part));
        return part;
      }),
    );
  }

  /** Deletes one item of the researcher, or all of them. */
  delete(userId: string, id?: string): Promise<Result<void>> {
    return tryCatch(() =>
      this.database.transaction(async (tx) => {
        await this.lockAccount(tx, userId);
        await tx
          .delete(assistantMemories)
          .where(
            and(
              eq(assistantMemories.userId, userId),
              id === undefined ? undefined : eq(assistantMemories.id, id),
            ),
          );
        // The time now and not that of the transaction, which may have waited for the lock while
        // another question was sent.
        await this.markDeleted(tx, userId, sql`clock_timestamp()`);
      }),
    );
  }

  /** Answers to questions from before `moment` can change nothing any more. It never moves back. */
  private async markDeleted(tx: Transaction, userId: string, moment: SQL): Promise<void> {
    const { userId: target, memoryDeletedAt } = assistantPreferences;
    await tx
      .insert(assistantPreferences)
      .values({ userId, memoryDeletedAt: moment })
      .onConflictDoUpdate({
        target,
        set: { memoryDeletedAt: sql`greatest(${memoryDeletedAt}, excluded.memory_deleted_at)` },
      });
  }

  /** Changes and deletes of one researcher go one after another, and account closure too. */
  private async lockAccount(tx: Transaction, userId: string): Promise<void> {
    if (!(await lockUserAccount(tx, userId, "update")) || !(await isLivingUser(tx, userId))) {
      throw AppError.forbidden("This account is closed");
    }
  }

  private async refuseAfterDelete(tx: Transaction, { userId, turnId }: OwnTurn): Promise<void> {
    // Compared in the database, because a Date drops the microseconds.
    const deletedSince = await tx
      .select({ userId: assistantPreferences.userId })
      .from(assistantPreferences)
      .where(
        and(
          eq(assistantPreferences.userId, userId),
          exists(
            tx
              .select({ id: assistantTurns.id })
              .from(assistantTurns)
              .where(
                and(
                  eq(assistantTurns.id, turnId),
                  gt(assistantPreferences.memoryDeletedAt, assistantTurns.createdAt),
                ),
              ),
          ),
        ),
      );
    if (deletedSince.length > 0) {
      throw AppError.conflict(
        "The researcher deleted something from the memory, or changed it in a newer question, while you were answering. So this answer can change nothing in it any more. Say so, and that they can say it again in a new question.",
      );
    }
  }

  private async apply(
    tx: Transaction,
    { userId, threadId, turnId }: OwnTurn,
    change: MemoryChange,
    items: MemoryItem[],
  ): Promise<AssistantMemoryPart> {
    const type = "memory";
    if (change.action !== "add") {
      const removed = items.find(({ id }) => id === change.id);
      if (!removed) throw AppError.conflict("This item is gone, so nothing was changed.");
      if (change.action === "replace") refuseKnown(items, change.text);
      await tx.delete(assistantMemories).where(eq(assistantMemories.id, removed.id));
      // Stops the answers to older questions, but not this one.
      const { id, createdAt } = assistantTurns;
      const asked = tx.select({ createdAt }).from(assistantTurns).where(eq(id, turnId));
      await this.markDeleted(tx, userId, sql`(${asked})`);
      if (change.action === "remove") {
        return { type, action: "removed", ...removed, previousText: null };
      }
      // Under a new id, so Delete next to an older answer never deletes what came later.
      const added = await this.insert(tx, { userId, threadId, ...change });
      return { type, action: "replaced", ...added, previousText: removed.text };
    }

    refuseKnown(items, change.text);
    if (items.length >= MEMORIES_MAX) {
      throw AppError.conflict(
        `The memory is full with ${MEMORIES_MAX} items. The researcher can delete some in the memory list.`,
      );
    }
    const added = await this.insert(tx, { userId, threadId, ...change });
    return { type, action: "added", ...added, previousText: null };
  }

  private async insert(
    tx: Transaction,
    { userId, threadId, kind, text }: Omit<MemoryItem, "id"> & Pick<OwnTurn, "userId" | "threadId">,
  ): Promise<MemoryItem> {
    const [added] = await tx
      .insert(assistantMemories)
      .values({ userId, threadId, kind, text })
      .returning(itemColumns);
    return added;
  }

  private itemsOf(db: DatabaseInstance | Transaction, userId: string): Promise<MemoryItem[]> {
    return db
      .select(itemColumns)
      .from(assistantMemories)
      .where(eq(assistantMemories.userId, userId))
      .orderBy(asc(assistantMemories.createdAt), asc(assistantMemories.id));
  }
}

function refuseKnown(items: MemoryItem[], text: string): void {
  if (items.some((item) => saysTheSame(item.text, text))) {
    throw AppError.conflict("This is already remembered, so nothing was changed.");
  }
}
