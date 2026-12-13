import type { NotificationMessage } from "../modules/notifications/core/models/notification.ts";
export const env = { NOTIFICATIONS_ENCRYPTION_KEY: "ab".repeat(32) };
export const url = "https://hooks.slack.com/services/T123/B456/fixtureToken";
export const message = {
  event: "request_approved",
  requestId: "request-id",
  items: "2 × <script> & @everyone",
  startsAt: "2026-11-02T10:00:00.000Z",
  endsAt: "2026-11-04T10:00:00.000Z",
} satisfies NotificationMessage;
