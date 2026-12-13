import { and, eq, inArray, lte, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { randomUUID } from "node:crypto";

import * as s from "../../../../../db/schema.ts";
import type { Delivery } from "../../../infrastructure/adapters/delivery.ts";
import type { DeliveryStore } from "../../services/request-notifications.server.ts";
export const maxAttempts = 8;
export function retryState(attempts: number, now: Date) {
  return attempts >= maxAttempts
    ? { status: "failed" as const, availableAt: now, finishedAt: now }
    : {
        status: "pending" as const,
        availableAt: new Date(now.getTime() + Math.min(3600000, 30000 * 2 ** (attempts - 1))),
        finishedAt: null,
      };
}

export async function deliverOutbox(
  store: DeliveryStore,
  deliver: Delivery,
  now = new Date(),
  limit = 5,
  completionClock: () => Date = () => new Date(),
) {
  const db = store.db;
  // A lease survives worker crashes. Claims use a short transaction.
  const claimed = await db.transaction(async (tx) => {
    await tx
      .update(s.notificationOutbox)
      .set({
        status: "failed",
        finishedAt: now,
        lastError: "Delivery attempts exhausted",
        claimToken: null,
      })
      .where(
        and(
          eq(s.notificationOutbox.status, "sending"),
          lte(s.notificationOutbox.availableAt, now),
          sql`${s.notificationOutbox.attempts} >= ${maxAttempts}`,
        ),
      );
    const rows = await tx
      .select()
      .from(s.notificationOutbox)
      .where(
        and(
          inArray(s.notificationOutbox.status, ["pending", "sending"]),
          lte(s.notificationOutbox.availableAt, now),
          sql`${s.notificationOutbox.attempts} < ${maxAttempts}`,
        ),
      )
      .orderBy(s.notificationOutbox.createdAt)
      .limit(Math.min(5, Math.max(1, limit)))
      .for("update", { skipLocked: true });
    const results = [];
    for (const row of rows) {
      const [updated] = await tx
        .update(s.notificationOutbox)
        .set({
          status: "sending",
          attempts: row.attempts + 1,
          claimToken: randomUUID(),
          availableAt: new Date(now.getTime() + 120000),
        })
        .where(eq(s.notificationOutbox.id, row.id))
        .returning();
      results.push(updated);
    }
    return results;
  });
  if (!claimed.length) return 0;
  // Share the existing one-connection factory with telemetry. It preserves
  // verified TLS and rotating credentials, and is never the application pool.
  const owned = store.createSyncClient();
  const deliveryDb = drizzle(owned, { schema: s });
  try {
    for (const row of claimed) {
      // The owner privacy job shares this lock. A payload leased before
      // erasure is re-read before sending, and erasure waits for active sends.
      const cancellation = new AbortController();
      await deliveryDb
        .transaction(async (tx) => {
          cancellation.signal.throwIfAborted();
          await tx.execute(sql`select pg_advisory_xact_lock(742015)`);
          cancellation.signal.throwIfAborted();
          const claim = and(
            eq(s.notificationOutbox.id, row.id),
            eq(s.notificationOutbox.claimToken, row.claimToken ?? ""),
            eq(s.notificationOutbox.status, "sending"),
          );
          const [current] = await tx.select().from(s.notificationOutbox).where(claim);
          if (!current) return;
          cancellation.signal.throwIfAborted();
          try {
            const status = await deliver(current, cancellation.signal, tx);
            cancellation.signal.throwIfAborted();
            const finishedAt = completionClock();
            await tx
              .update(s.notificationOutbox)
              .set({ status, finishedAt, claimToken: null, lastError: null })
              .where(claim);
          } catch {
            cancellation.signal.throwIfAborted();
            // Provider errors can contain webhook credentials.
            await tx
              .update(s.notificationOutbox)
              .set({
                ...retryState(row.attempts, completionClock()),
                claimToken: null,
                lastError: "Delivery failed. Check the channel configuration.",
              })
              .where(claim);
          }
        })
        .catch(async (error: unknown) => {
          // postgres.js may resume a callback after its outer promise rejected.
          // Fence all later preparation and abort an active transport immediately.
          cancellation.abort();
          await owned.end({ timeout: 0 }).catch(() => {});
          throw error;
        });
    }
    return claimed.length;
  } finally {
    await owned.end({ timeout: 0 }).catch(() => {});
  }
}
