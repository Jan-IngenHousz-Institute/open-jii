import type { SendMailOptions } from "nodemailer";
import type { Mock } from "vitest";

import { eq, notificationDeliveries, notifications } from "@repo/database";
import type { DatabaseInstance } from "@repo/database";

import type { NotificationsService } from "../common/modules/email/services/notifications/notifications.service";
import type { ClaimedDelivery } from "../notifications/core/models/notification-delivery.model";

export interface QueuedDelivery {
  notificationId: string;
  type: string;
  channel: string;
  status: string;
}

/**
 * The emails dispatch queued for one person. Dispatch no longer sends, so a producer
 * spec asks for this instead of spying on the adapter; the worker's own spec is what
 * proves a queued row turns into a send.
 */
export function queuedDeliveriesFor(
  database: DatabaseInstance,
  recipientId: string,
): Promise<QueuedDelivery[]> {
  return database
    .select({
      notificationId: notificationDeliveries.notificationId,
      type: notifications.type,
      channel: notificationDeliveries.channel,
      status: notificationDeliveries.status,
    })
    .from(notificationDeliveries)
    .innerJoin(notifications, eq(notifications.id, notificationDeliveries.notificationId))
    .where(eq(notifications.recipientId, recipientId));
}

/** Narrows a claim, and says so plainly when the case meant to claim something. */
export function claimedRow(value: ClaimedDelivery | null): ClaimedDelivery {
  if (value === null) {
    throw new Error("expected a row to be claimed, got none");
  }
  return value;
}

export async function withNotificationTransport(
  service: NotificationsService,
  recipientEmail: string,
  run: (sendMail: Mock<(message: SendMailOptions) => Promise<unknown>>) => Promise<void>,
): Promise<void> {
  const sendMail = vi.fn<(message: SendMailOptions) => Promise<unknown>>().mockResolvedValue({
    messageId: "test-message-id",
    accepted: [recipientEmail],
    rejected: [],
    pending: [],
  });
  const transport = vi
    .spyOn(
      service as unknown as { createMailTransport: () => { sendMail: typeof sendMail } },
      "createMailTransport",
    )
    .mockReturnValue({ sendMail });
  try {
    await run(sendMail);
  } finally {
    transport.mockRestore();
  }
}
