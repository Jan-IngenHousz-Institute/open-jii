import { z } from "zod";

export const proposalNotificationEvents = [
  "proposal_submitted",
  "proposal_resubmitted",
  "proposal_changes_requested",
  "proposal_message_posted",
  "proposal_approved",
  "proposal_declined",
  "proposal_cancelled",
  "proposal_closed",
  "proposal_draft_reminder",
  "allocation_overdue",
] as const;
export type ProposalNotificationEvent = (typeof proposalNotificationEvents)[number];
export const requestNotificationEvents = [
  "access_requested",
  "contact_linked",
  "request_created",
  "request_approved",
  "request_declined",
  "request_cancelled",
  "request_partially_fulfilled",
  "request_fulfilled",
] as const;
export const accountNotificationEvents = ["openjii_account_connected"] as const;
export const notificationEvents = [
  ...accountNotificationEvents,
  ...requestNotificationEvents,
  ...proposalNotificationEvents,
] as const;
export const channelSchema = z.enum(["slack", "discord", "email"]);
export type Channel = z.infer<typeof channelSchema>;
export type NotificationEvent = (typeof notificationEvents)[number];
export const settingsInput = z.object({
  channel: channelSchema,
  enabled: z.boolean(),
  events: z.array(z.enum(notificationEvents)).max(notificationEvents.length),
  webhook: z.string().max(500).optional(),
  clearWebhook: z.boolean().default(false),
});
// oxlint-disable-next-line typescript/consistent-type-definitions -- JSON payloads require the implicit index signature of a type alias.
export type ProposalNotificationMessage = {
  event: ProposalNotificationEvent;
  proposalId: string;
  reference: string;
  status: string;
  collectOn: string;
  returnBy: string;
  withChanges: boolean;
  audience: "team" | "requester";
  title?: string;
  expiresOn?: string;
};
export type NotificationMessage =
  | { event: "openjii_account_connected"; reference: string }
  | { event: "allocation_overdue"; weekOf: string }
  | ProposalNotificationMessage
  | {
      event:
        | Exclude<(typeof requestNotificationEvents)[number], "access_requested" | "contact_linked">
        | "test";
      requestId: string | null;
      items: string;
      startsAt: string;
      endsAt: string;
    }
  | { event: "access_requested"; reference: string }
  | { event: "contact_linked"; reference: string };
