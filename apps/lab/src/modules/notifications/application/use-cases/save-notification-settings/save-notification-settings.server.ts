import { eq } from "drizzle-orm";

import { domainTransaction } from "../../../../../common/transaction.server.ts";
import type { Actor } from "../../../../../common/transaction.server.ts";
import type { Database } from "../../../../../db/client.server.ts";
import * as s from "../../../../../db/schema.ts";
import { writeEvent } from "../../../../equipment/application/services/register-events.server.ts";
import { requireRole } from "../../../../identity/core/rules/auth-policy.ts";
import { settingsInput } from "../../../core/models/notification.ts";
import { emailAdapter } from "../../../infrastructure/adapters/notification-delivery.server.ts";
import { encryptWebhook } from "../../../infrastructure/adapters/webhook-secrets.server.ts";
export async function saveNotificationSettings(
  db: Database,
  actor: Actor,
  input: unknown,
  environment: Record<string, string | undefined>,
) {
  requireRole(actor.role, "admin");
  const command = settingsInput.parse(input);
  return domainTransaction(db, async (tx) => {
    const [old] = await tx
      .select()
      .from(s.notificationSettings)
      .where(eq(s.notificationSettings.channel, command.channel));
    const webhook = command.webhook?.trim();
    if (command.clearWebhook && webhook) throw new Error("Clear or replace the webhook, not both");
    if (command.channel === "email" && webhook) throw new Error("Email does not use a webhook");
    const encryptedWebhook = webhook
      ? encryptWebhook(command.channel, webhook, environment)
      : command.clearWebhook
        ? null
        : (old?.encryptedWebhook ?? null);
    const webhookSuffix = webhook
      ? webhook.slice(-4)
      : command.clearWebhook
        ? null
        : (old?.webhookSuffix ?? null);
    if (command.enabled && command.channel !== "email" && !encryptedWebhook)
      throw new Error("Set a webhook before enabling this channel");
    if (
      command.enabled &&
      command.channel === "email" &&
      (emailAdapter(environment) === "disabled" ||
        (emailAdapter(environment) === "ses" && !environment.NOTIFICATIONS_EMAIL_FROM))
    )
      throw new Error("Configure the email adapter and sender before enabling email");
    const values = {
      channel: command.channel,
      enabled: command.enabled,
      events: [...new Set(command.events)],
      encryptedWebhook,
      webhookSuffix,
      updatedAt: new Date(),
    };
    await tx.insert(s.notificationSettings).values(values).onConflictDoUpdate({
      target: s.notificationSettings.channel,
      set: values,
    });
    await writeEvent(tx, actor.id, "notification_settings_changed", null, {
      channel: command.channel,
      enabled: command.enabled,
      events: values.events,
      webhookChanged: Boolean(webhook || command.clearWebhook),
    });
    return { saved: true };
  });
}
