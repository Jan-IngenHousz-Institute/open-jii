import { eq, sql } from "drizzle-orm";

import type { Transaction } from "../../../../common/transaction.server.ts";
import * as s from "../../../../db/schema.ts";
import { proposalNotificationEvents } from "../../core/models/notification.ts";
import type {
  ProposalNotificationEvent,
  ProposalNotificationMessage,
} from "../../core/models/notification.ts";

export async function enqueueProposalNotifications(
  tx: Transaction,
  eventId: string,
  kind: string,
  payload: s.JsonObject,
  actor: string,
) {
  if (
    !proposalNotificationEvents.some((event) => event === kind) ||
    kind === "allocation_overdue" ||
    typeof payload.proposalId !== "string" ||
    payload.notify === false
  )
    return;
  const event = kind as ProposalNotificationEvent;
  const [proposal] = await tx
    .select()
    .from(s.proposals)
    .where(eq(s.proposals.id, payload.proposalId));
  if (!proposal) throw new Error("Notification proposal was not found");
  const team =
    ["proposal_submitted", "proposal_resubmitted"].includes(event) ||
    (["proposal_message_posted", "proposal_cancelled"].includes(event) &&
      actor === proposal.requesterUserId);
  const requester = !team;
  const settings = await tx
    .select()
    .from(s.notificationSettings)
    .where(eq(s.notificationSettings.enabled, true));
  const admins = team
    ? await tx
        .select()
        .from(s.user)
        .where(sql`'admin' = any(string_to_array(${s.user.role}, ','))`)
    : [];
  for (const setting of settings) {
    if (!setting.events.includes(event)) continue;
    const base: ProposalNotificationMessage = {
      event,
      proposalId: proposal.id,
      reference: proposal.reference,
      status: proposal.status,
      collectOn: proposal.collectOn ?? "",
      returnBy: proposal.returnBy ?? "",
      withChanges: payload.withChanges === true,
      audience: "team",
      ...(event === "proposal_draft_reminder"
        ? {
            expiresOn: new Date(proposal.updatedAt.getTime() + 90 * 86400000).toISOString(),
          }
        : {}),
    };
    if (setting.channel !== "email") {
      if (team)
        await tx
          .insert(s.notificationOutbox)
          .values({ eventId, channel: setting.channel, message: base });
      continue;
    }
    const recipients = [
      ...admins.map((user) => ({ user, audience: "team" as const })),
      ...(requester
        ? (await tx.select().from(s.user).where(eq(s.user.id, proposal.requesterUserId))).map(
            (user) => ({ user, audience: "requester" as const }),
          )
        : []),
    ];
    for (const { user, audience } of recipients) {
      if (!user.emailVerified || user.banned || user.accessStatus !== "approved") continue;
      const [closed] = await tx
        .select()
        .from(s.accountClosures)
        .where(eq(s.accountClosures.userId, user.id));
      if (closed) continue;
      const [preference] = await tx
        .select()
        .from(s.notificationPreferences)
        .where(eq(s.notificationPreferences.userId, user.id));
      if (audience === "requester" && preference?.emailEnabled === false) continue;
      await tx
        .insert(s.notificationOutbox)
        .values({
          eventId,
          channel: "email",
          recipientUserId: user.id,
          message: { ...base, audience, title: proposal.title },
        })
        .onConflictDoNothing();
    }
  }
}
