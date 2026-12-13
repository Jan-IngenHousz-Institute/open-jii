import { eq, sql } from "drizzle-orm";

import type { Transaction } from "../../../../common/transaction.server.ts";
import * as s from "../../../../db/schema.ts";
export async function enqueueAccessNotifications(tx: Transaction, eventId: string) {
  const settings = await tx
    .select()
    .from(s.notificationSettings)
    .where(eq(s.notificationSettings.enabled, true));
  const message = { event: "access_requested" as const, reference: eventId };
  for (const setting of settings) {
    if (!setting.events.includes("access_requested")) continue;
    if (setting.channel !== "email") {
      await tx.insert(s.notificationOutbox).values({ eventId, channel: setting.channel, message });
      continue;
    }
    const admins = await tx
      .select()
      .from(s.user)
      .where(
        sql`'admin' = any(string_to_array(${s.user.role}, ',')) AND ${s.user.accessStatus} = 'approved' AND ${s.user.emailVerified} = true AND coalesce(${s.user.banned}, false) = false`,
      );
    for (const admin of admins)
      await tx.insert(s.notificationOutbox).values({
        eventId,
        channel: "email",
        recipientUserId: admin.id,
        message,
      });
  }
}
