import { and, inArray, lt } from "drizzle-orm";

import type { Database } from "../../../../../db/client.server.ts";
import { notificationOutbox } from "../../../../../db/schema.ts";
export function notificationRetentionDays(environment: Record<string, string | undefined>) {
  const raw = environment.NOTIFICATIONS_RETENTION_DAYS?.trim() || "90";
  const days = Number(raw);
  if (!/^\d+$/.test(raw) || !Number.isInteger(days) || days < 1 || days > 3650)
    throw new Error("Notification retention must be an integer from 1 through 3650 days");
  return days;
}
export async function pruneNotifications(db: Database, days: number, now = new Date()) {
  const cutoff = new Date(now.getTime() - days * 86400000);
  const removed = await db
    .delete(notificationOutbox)
    .where(
      and(
        inArray(notificationOutbox.status, ["sent", "failed", "skipped"]),
        lt(notificationOutbox.finishedAt, cutoff),
      ),
    )
    .returning({ id: notificationOutbox.id });
  return removed.length;
}
