import type { NotificationMessage } from "../../../notifications/core/models/notification.ts";
import { formatMessage } from "../../../notifications/core/rules/notification-messages.ts";

export interface OverdueAllocation {
  borrower: string;
  assetTag: string;
  asset: string;
  dueAt: string;
  daysOverdue: number;
}
type EquipmentNotificationMessage = Exclude<
  NotificationMessage,
  { event: "openjii_account_connected" } | { event: "access_requested"; reference: string }
>;

const labels = {
  contact_linked: "Borrower contact linked to an account",
  request_created: "New equipment request",
  request_approved: "Equipment request approved",
  request_declined: "Equipment request declined",
  request_cancelled: "Equipment request cancelled",
  request_partially_fulfilled: "Equipment request partly delivered",
  request_fulfilled: "Equipment request delivered",
  proposal_submitted: "New equipment proposal",
  proposal_resubmitted: "Equipment proposal resubmitted",
  proposal_changes_requested: "Changes requested for your proposal",
  proposal_message_posted: "New proposal message",
  proposal_approved: "Equipment proposal approved",
  proposal_declined: "Equipment proposal declined",
  proposal_cancelled: "Equipment proposal cancelled",
  proposal_closed: "Equipment proposal closed",
  proposal_draft_reminder: "Your proposal draft will expire",
  allocation_overdue: "Weekly overdue equipment digest",
  test: "[Test] New equipment request",
};
export function formatEquipmentMessage(
  message: EquipmentNotificationMessage,
  origin: string,
  overdue: OverdueAllocation[] = [],
) {
  const contact = message.event === "contact_linked";
  const proposal = "proposalId" in message;
  const digest = "weekOf" in message;
  const administrative = !proposal && "reference" in message;
  const link = new URL(
    digest
      ? "/timeline"
      : proposal
        ? `/proposals/${encodeURIComponent(message.proposalId)}`
        : contact
          ? "/admin/reference"
          : "/requests",
    new URL(origin).origin,
  );
  if (contact) link.hash = "people";
  if ("requestId" in message) {
    link.searchParams.set("tab", "all");
    if (message.requestId) link.searchParams.set("q", message.requestId);
  }
  const subject = `openJII Lab: ${labels[message.event]}`;
  const action = digest
    ? "View allocations"
    : proposal
      ? "View proposal"
      : administrative
        ? "View administration"
        : "View request";
  const fields =
    "weekOf" in message
      ? [
          ["Week of (UTC)", message.weekOf],
          ...overdue.flatMap((row) => [
            ["Borrower", row.borrower],
            ["Asset", `${row.assetTag} — ${row.asset}`],
            ["Due date", `${row.dueAt} UTC`],
            ["Days overdue", String(row.daysOverdue)],
          ]),
        ]
      : "proposalId" in message
        ? [
            ["Proposal", message.reference],
            ["Status", message.status.replaceAll("_", " ")],
            ["Collect on", message.collectOn || "Not set"],
            ["Return by", message.returnBy || "Not set"],
            ...(message.withChanges ? [["Decision", "With changes"]] : []),
            ...(message.expiresOn ? [["Draft expires on", message.expiresOn]] : []),
          ]
        : "requestId" in message
          ? [
              ["Request", message.requestId ?? "Test — no request created"],
              ["Items", message.items],
              ["From", message.startsAt ? `${message.startsAt} UTC` : "Not set"],
              ["Until", message.endsAt ? `${message.endsAt} UTC` : "Not set"],
            ]
          : [["Reference", message.reference]];

  // Titles belong only to individual email. Chat uses the minimised fields above.
  const emailFields = proposal && message.title ? [...fields, ["Title", message.title]] : fields;
  return formatMessage(
    {
      subject,
      path: `${link.pathname}${link.search}${link.hash}`,
      action,
      fields,
      emailFields,
    },
    origin,
  );
}
