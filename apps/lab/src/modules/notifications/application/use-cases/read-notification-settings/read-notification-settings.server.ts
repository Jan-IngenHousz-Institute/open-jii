import { desc, sql } from "drizzle-orm";

import type { Actor } from "../../../../../common/transaction.server.ts";
import type { Database } from "../../../../../db/client.server.ts";
import * as s from "../../../../../db/schema.ts";
import { requireRole } from "../../../../identity/core/rules/auth-policy.ts";
export async function readNotificationSettings(db: Database, actor: Actor) {
  requireRole(actor.role, "admin");
  const settings = await db
    .select({
      channel: s.notificationSettings.channel,
      enabled: s.notificationSettings.enabled,
      events: s.notificationSettings.events,
      webhookSuffix: s.notificationSettings.webhookSuffix,
    })
    .from(s.notificationSettings);
  const recent = await db
    .select({
      id: s.notificationOutbox.id,
      channel: s.notificationOutbox.channel,
      status: s.notificationOutbox.status,
      event: sql<string>`${s.notificationOutbox.message}->>'event'`,
      finishedAt: s.notificationOutbox.finishedAt,
      attempts: s.notificationOutbox.attempts,
      lastError: s.notificationOutbox.lastError,
      createdAt: s.notificationOutbox.createdAt,
    })
    .from(s.notificationOutbox)
    .orderBy(desc(s.notificationOutbox.createdAt))
    .limit(30);
  return { settings, recent };
}
