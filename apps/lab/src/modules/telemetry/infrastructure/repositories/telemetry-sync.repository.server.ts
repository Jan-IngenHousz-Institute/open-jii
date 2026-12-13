import { and, desc, eq, lt, sql } from "drizzle-orm";

import type { Transaction } from "../../../../common/transaction.server.ts";
import type { Database } from "../../../../db/client.server.ts";
import * as s from "../../../../db/schema.ts";

export async function createQueuedSyncRun(db: Database) {
  return db.insert(s.syncRuns).values({ status: "queued" }).returning();
}

export async function tryTelemetrySyncLock(tx: Transaction) {
  return tx.execute(sql`select pg_try_advisory_xact_lock(742014) as acquired`);
}

export async function updateSyncRun(
  db: Database | Transaction,
  id: string,
  changes: Partial<
    Pick<typeof s.syncRuns.$inferInsert, "status" | "finishedAt" | "stats" | "error">
  >,
) {
  return db.update(s.syncRuns).set(changes).where(eq(s.syncRuns.id, id)).returning();
}

export async function failInterruptedSyncRuns(tx: Transaction) {
  return tx
    .update(s.syncRuns)
    .set({
      status: "failed",
      finishedAt: new Date(),
      error: "Previous queued attempt was interrupted before finishing",
    })
    .where(
      and(
        eq(s.syncRuns.status, "queued"),
        lt(s.syncRuns.startedAt, new Date(Date.now() - 3600000)),
      ),
    );
}

export async function readLastSuccessfulSyncRun(tx: Transaction) {
  return tx
    .select()
    .from(s.syncRuns)
    .where(eq(s.syncRuns.status, "success"))
    .orderBy(desc(s.syncRuns.startedAt))
    .limit(1);
}
