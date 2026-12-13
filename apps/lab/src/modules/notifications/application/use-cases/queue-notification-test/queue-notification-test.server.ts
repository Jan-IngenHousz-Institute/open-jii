import { and, desc, eq, sql } from "drizzle-orm";

import { domainTransaction } from "../../../../../common/transaction.server.ts";
import type { Actor } from "../../../../../common/transaction.server.ts";
import type { Database } from "../../../../../db/client.server.ts";
import * as s from "../../../../../db/schema.ts";
import { writeEvent } from "../../../../equipment/application/services/register-events.server.ts";
import { requireRole } from "../../../../identity/core/rules/auth-policy.ts";
import type { Channel } from "../../../core/models/notification.ts";
export async function queueNotificationTest(db: Database, actor: Actor, channel: Channel) {
  requireRole(actor.role, "admin");
  return domainTransaction(db, async (tx) => {
    const [setting] = await tx
      .select()
      .from(s.notificationSettings)
      .where(eq(s.notificationSettings.channel, channel));
    if (!setting?.enabled) throw new Error("Enable and save this channel before testing it");
    const [latest] = await tx
      .select()
      .from(s.notificationOutbox)
      .where(
        and(
          eq(s.notificationOutbox.channel, channel),
          sql`${s.notificationOutbox.message}->>'event' = 'test'`,
        ),
      )
      .orderBy(desc(s.notificationOutbox.createdAt))
      .limit(1);
    if (latest && Date.now() - latest.createdAt.getTime() < 30000)
      throw new Error("Wait 30 seconds before sending another test");
    const startsAt = new Date();
    const [row] = await tx
      .insert(s.notificationOutbox)
      .values({
        channel,
        recipientUserId: channel === "email" ? actor.id : null,
        message: {
          event: "test",
          requestId: null,
          items: "1 × Example instrument (synthetic)",
          startsAt: startsAt.toISOString(),
          endsAt: new Date(startsAt.getTime() + 86400000).toISOString(),
        },
      })
      .returning({ id: s.notificationOutbox.id });
    await writeEvent(tx, actor.id, "notification_test_queued", null, {
      channel,
      notificationId: row.id,
    });
    return row;
  });
}
