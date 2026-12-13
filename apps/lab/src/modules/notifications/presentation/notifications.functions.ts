import { createServerFn } from "@tanstack/react-start";
import { setResponseHeader } from "@tanstack/react-start/server";
import { z } from "zod";

import { database } from "../../../db/client.server.ts";
import { ensureAdmin, ensureSession } from "../../identity/presentation/auth.functions.ts";
import { queueNotificationTest } from "../application/use-cases/queue-notification-test/queue-notification-test.server.ts";
import { readEmailPreference } from "../application/use-cases/read-email-preference/read-email-preference.server.ts";
import { readNotificationSettings } from "../application/use-cases/read-notification-settings/read-notification-settings.server.ts";
import { saveEmailPreference } from "../application/use-cases/save-email-preference/save-email-preference.server.ts";
import { saveNotificationSettings } from "../application/use-cases/save-notification-settings/save-notification-settings.server.ts";
import { channelSchema, settingsInput } from "../core/models/notification.ts";
export const getNotificationSettings = createServerFn({
  method: "GET",
}).handler(async () => {
  const session = await ensureAdmin();
  setResponseHeader("Cache-Control", "no-store");
  return readNotificationSettings(database().db, session.user);
});
export const updateNotificationSettings = createServerFn({ method: "POST" })
  .validator(settingsInput)
  .handler(async ({ data }) => {
    const session = await ensureAdmin();
    return saveNotificationSettings(database().db, session.user, data, process.env);
  });
export const testNotification = createServerFn({ method: "POST" })
  .validator(z.object({ channel: channelSchema }))
  .handler(async ({ data }) => {
    const session = await ensureAdmin();
    return queueNotificationTest(database().db, session.user, data.channel);
  });
export const getEmailPreference = createServerFn({ method: "GET" }).handler(async () => {
  const session = await ensureSession();
  setResponseHeader("Cache-Control", "no-store");
  return readEmailPreference(database().db, session.user.id);
});
export const updateEmailPreference = createServerFn({ method: "POST" })
  .validator(z.object({ enabled: z.boolean() }))
  .handler(async ({ data }) => {
    const session = await ensureSession();
    return saveEmailPreference(database().db, session.user, data.enabled);
  });
