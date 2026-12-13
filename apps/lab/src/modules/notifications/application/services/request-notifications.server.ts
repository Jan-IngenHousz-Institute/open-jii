import { eq, sql } from "drizzle-orm";

import type { Transaction } from "../../../../common/transaction.server.ts";
import type { createDatabase } from "../../../../db/client.server.ts";
import * as s from "../../../../db/schema.ts";
import { requestNotificationEvents } from "../../core/models/notification.ts";
import type { NotificationMessage } from "../../core/models/notification.ts";
export type DeliveryStore = Pick<ReturnType<typeof createDatabase>, "db" | "createSyncClient">;
export async function enqueueRequestNotifications(
  tx: Transaction,
  eventId: string,
  kind: string,
  payload: s.JsonObject,
) {
  if (kind === "contact_linked") {
    const settings = await tx
      .select()
      .from(s.notificationSettings)
      .where(eq(s.notificationSettings.enabled, true));
    const admins = await tx
      .select()
      .from(s.user)
      .where(sql`'admin' = any(string_to_array(${s.user.role}, ','))`);
    const message: NotificationMessage = {
      event: "contact_linked",
      reference: eventId,
    };
    for (const setting of settings) {
      if (!setting.events.includes("contact_linked")) continue;
      if (setting.channel !== "email")
        await tx
          .insert(s.notificationOutbox)
          .values({ eventId, channel: setting.channel, message });
      else
        for (const recipient of admins)
          if (recipient.emailVerified && !recipient.banned && recipient.accessStatus === "approved")
            await tx.insert(s.notificationOutbox).values({
              eventId,
              channel: "email",
              recipientUserId: recipient.id,
              message,
            });
    }
    return;
  }
  if (
    !requestNotificationEvents.some((event) => event === kind) ||
    kind === "access_requested" ||
    typeof payload.requestId !== "string"
  )
    return;
  const event = kind as Exclude<
    (typeof requestNotificationEvents)[number],
    "access_requested" | "contact_linked"
  >;
  const [row] = await tx
    .select({
      request: s.requests,
      person: { userId: s.people.userId, email: s.people.email },
      type: s.assetTypes,
    })
    .from(s.requests)
    .innerJoin(s.people, eq(s.people.id, s.requests.requesterPersonId))
    .innerJoin(s.assetTypes, eq(s.assetTypes.id, s.requests.typeId))
    .where(eq(s.requests.id, payload.requestId));
  if (!row) throw new Error("Notification request was not found");
  if (row.request.proposalId && ["request_created", "request_approved"].includes(event)) return;
  const message: NotificationMessage = {
    event,
    requestId: row.request.id,
    items: `${row.request.quantity} × ${row.type.name}`,
    startsAt: row.request.startsAt.toISOString(),
    endsAt: row.request.endsAt.toISOString(),
  };
  const settings = await tx
    .select()
    .from(s.notificationSettings)
    .where(eq(s.notificationSettings.enabled, true));
  for (const setting of settings) {
    if (!setting.events.includes(event)) continue;
    if (setting.channel !== "email") {
      await tx.insert(s.notificationOutbox).values({ eventId, channel: setting.channel, message });
      continue;
    }
    const recipients =
      event === "request_created"
        ? await tx
            .select()
            .from(s.user)
            .where(sql`'admin' = any(string_to_array(${s.user.role}, ','))`)
        : row.person.userId
          ? await tx.select().from(s.user).where(eq(s.user.id, row.person.userId))
          : row.person.email
            ? await tx
                .select()
                .from(s.user)
                .where(sql`lower(${s.user.email}) = lower(${row.person.email})`)
            : [];
    for (const recipient of recipients) {
      if (!recipient.emailVerified || recipient.banned) continue;
      const [preference] = await tx
        .select()
        .from(s.notificationPreferences)
        .where(eq(s.notificationPreferences.userId, recipient.id));
      if (event !== "request_created" && preference?.emailEnabled === false) continue;
      await tx.insert(s.notificationOutbox).values({
        eventId,
        channel: "email",
        recipientUserId: recipient.id,
        message,
      });
    }
  }
}
