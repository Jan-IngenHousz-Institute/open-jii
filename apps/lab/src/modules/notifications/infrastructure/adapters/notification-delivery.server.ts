import { SESv2Client, SendEmailCommand } from "@aws-sdk/client-sesv2";
import type { SESv2ClientConfig } from "@aws-sdk/client-sesv2";
import { eq } from "drizzle-orm";

import type { Database } from "../../../../db/client.server.ts";
import * as s from "../../../../db/schema.ts";
import { formatEquipmentMessage } from "../../../equipment/core/rules/equipment-notification-messages.ts";
import { formatIdentityMessage } from "../../../identity/core/rules/identity-notification-messages.ts";
import { hasCurrentAdmission } from "../../../identity/infrastructure/repositories/admission.repository.server.ts";
import { readOverdueAllocations } from "../repositories/overdue-allocations.repository.server.ts";
import type { Delivery } from "./delivery.ts";
import { decryptWebhook } from "./webhook-secrets.server.ts";

type Environment = Record<string, string | undefined>;
export function emailAdapter(environment: Environment) {
  const adapter =
    environment.NOTIFICATIONS_EMAIL_ADAPTER ||
    (environment.NODE_ENV === "production" ? "disabled" : "console");
  if (
    !["disabled", "console", "ses"].includes(adapter) ||
    (environment.NODE_ENV === "production" && adapter === "console")
  )
    throw new Error("Choose a supported notification email adapter");
  return adapter;
}
export function configuredDelivery(
  db: Database,
  environment: Environment,
  request: (url: string, init: RequestInit) => Promise<Response> = fetch,
): Delivery {
  let ses: SESv2Client | undefined;
  return async (row, signal = new AbortController().signal, reader = db) => {
    signal.throwIfAborted();
    // Supersede daily proposal/borrower reminders already queued by older versions.
    if (
      row.message.event === "allocation_overdue" &&
      (!("weekOf" in row.message) || row.channel !== "email")
    )
      return "skipped";
    const [setting] = await reader
      .select()
      .from(s.notificationSettings)
      .where(eq(s.notificationSettings.channel, row.channel));
    signal.throwIfAborted();
    if (
      !setting?.enabled ||
      (row.message.event !== "test" && !setting.events.includes(row.message.event))
    )
      return "skipped";
    if ("proposalId" in row.message) {
      const [proposal] = await reader
        .select()
        .from(s.proposals)
        .where(eq(s.proposals.id, row.message.proposalId));
      signal.throwIfAborted();
      if (!proposal) return "skipped";
      if (row.channel !== "email" && row.message.audience !== "team") return "skipped";
      if (
        row.channel === "email" &&
        row.message.audience === "requester" &&
        row.recipientUserId !== proposal.requesterUserId
      )
        return "skipped";
    }
    const overdue = "weekOf" in row.message ? await readOverdueAllocations(reader, new Date()) : [];
    signal.throwIfAborted();
    if ("weekOf" in row.message && !overdue.length) return "skipped";
    const origin = environment.BETTER_AUTH_URL ?? "http://localhost:3100";
    const message =
      row.message.event === "openjii_account_connected" || row.message.event === "access_requested"
        ? formatIdentityMessage(row.message, origin)
        : formatEquipmentMessage(row.message, origin, overdue);
    if (row.channel !== "email") {
      if (!setting.encryptedWebhook) throw new Error("Webhook missing");
      const url = decryptWebhook(row.channel, setting.encryptedWebhook, environment);
      signal.throwIfAborted();
      const response = await request(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(row.channel === "slack" ? message.slack : message.discord),
        redirect: "error",
        signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]),
      });
      signal.throwIfAborted();
      // Do not read or log provider response bodies.
      await response.body?.cancel();
      if (!response.ok) throw new Error("Webhook delivery failed");
      return "sent";
    }
    const [recipient] = row.recipientUserId
      ? await reader.select().from(s.user).where(eq(s.user.id, row.recipientUserId))
      : [];
    signal.throwIfAborted();
    if (!recipient || !recipient.emailVerified || recipient.banned) return "skipped";
    const team = "proposalId" in row.message && row.message.audience === "team";
    if (
      (team ||
        ["request_created", "access_requested", "contact_linked", "allocation_overdue"].includes(
          row.message.event,
        )) &&
      !recipient.role?.split(",").includes("admin")
    )
      return "skipped";
    if (
      !team &&
      ![
        "request_created",
        "access_requested",
        "contact_linked",
        "test",
        "allocation_overdue",
      ].includes(row.message.event)
    ) {
      const [preference] = await reader
        .select()
        .from(s.notificationPreferences)
        .where(eq(s.notificationPreferences.userId, recipient.id));
      signal.throwIfAborted();
      if (preference?.emailEnabled === false) return "skipped";
    }
    const adapter = emailAdapter(environment);
    if (adapter === "disabled") return "skipped";
    if (!(await hasCurrentAdmission(reader, environment, recipient))) return "skipped";
    signal.throwIfAborted();
    if (adapter === "console") {
      console.info("[notifications] local email preview", {
        subject: message.subject,
        text: message.text,
        html: message.html,
      });
      return "sent";
    }
    if (!environment.NOTIFICATIONS_EMAIL_FROM) throw new Error("Email sender missing");
    ses ??= notificationSesClient(environment);
    await ses.send(
      new SendEmailCommand({
        FromEmailAddress: environment.NOTIFICATIONS_EMAIL_FROM,
        Destination: { ToAddresses: [recipient.email] },
        Content: {
          Simple: {
            Subject: { Data: message.subject, Charset: "UTF-8" },
            Body: {
              Text: { Data: message.text, Charset: "UTF-8" },
              Html: { Data: message.html, Charset: "UTF-8" },
            },
          },
        },
      }),
      { abortSignal: AbortSignal.any([signal, AbortSignal.timeout(10000)]) },
    );
    return "sent";
  };
}

// Endpoint/credentials overrides are a local-test seam, never runtime env inputs.
export function notificationSesClient(
  environment: Environment,
  overrides: Partial<Pick<SESv2ClientConfig, "endpoint" | "credentials">> = {},
  timeoutMs = 10000,
) {
  return new SESv2Client({
    ...overrides,
    region: environment.AWS_REGION ?? "eu-central-1",
    maxAttempts: 1,
    requestHandler: {
      requestTimeout: timeoutMs,
      connectionTimeout: 5000,
      throwOnRequestTimeout: true,
    },
  });
}
