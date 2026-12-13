import { and, eq, inArray } from "drizzle-orm";
import type { z } from "zod";

import type { Actor } from "../../../../../common/transaction.server.ts";
import { domainTransaction } from "../../../../../common/transaction.server.ts";
import type { Database } from "../../../../../db/client.server.ts";
import * as s from "../../../../../db/schema.ts";
import { isAdministrator } from "../../../../identity/core/rules/auth-policy.ts";
import { cancelProposalInput } from "../../../core/models/proposal.ts";
import { requireProposalVersion } from "../../../core/rules/proposal-version.ts";
import { proposalRecordById } from "../../services/proposal-access.server.ts";
import { requireProposalActor } from "../../services/proposal-authorization.server.ts";
import { closeCompletedProposal } from "../../services/proposal-lifecycle.server.ts";
import { writeEvent } from "../../services/register-events.server.ts";
export async function cancelOwnProposal(
  db: Database,
  actor: Actor,
  input: z.input<typeof cancelProposalInput>,
) {
  const data = cancelProposalInput.parse(input);
  return domainTransaction(db, async (tx) => {
    const proposal = await proposalRecordById(tx, actor, data.id);
    const user = await requireProposalActor(tx, actor);
    const isAdmin = isAdministrator(actor.role) && isAdministrator(user.role);
    if (isAdmin && proposal.requesterUserId !== actor.id && !data.reason)
      throw new Error("Give a reason for cancelling this proposal");
    requireProposalVersion(proposal, data.version);
    if (
      !["draft", "submitted", "changes_requested", "approved"].includes(proposal.status) ||
      proposal.cancelReason
    )
      throw new Error("This proposal cannot be cancelled here");
    const requests = await tx
      .select()
      .from(s.requests)
      .where(eq(s.requests.proposalId, proposal.id));
    const requestIds = requests.map((row) => row.id);
    const custody = requestIds.length
      ? await tx
          .select()
          .from(s.allocations)
          .where(
            and(
              inArray(s.allocations.requestId, requestIds),
              inArray(s.allocations.status, ["active", "ended"]),
            ),
          )
      : [];
    const reason = data.reason || "Cancelled by requester";
    const cancelledRequestIds: string[] = [];
    for (const request of requests) {
      if (!["requested", "approved"].includes(request.status)) continue;
      await tx
        .update(s.requests)
        .set({
          status: "cancelled",
          decidedBy: actor.id,
          decidedAt: new Date(),
        })
        .where(eq(s.requests.id, request.id));
      cancelledRequestIds.push(request.id);
      await writeEvent(tx, actor.id, "request_cancelled", null, {
        requestId: request.id,
        proposalId: proposal.id,
        decision: "cancelled",
      });
    }
    const planned = requestIds.length
      ? await tx
          .select()
          .from(s.allocations)
          .where(
            and(inArray(s.allocations.requestId, requestIds), eq(s.allocations.status, "planned")),
          )
      : [];
    for (const reservation of planned) {
      await tx
        .update(s.allocations)
        .set({ status: "cancelled" })
        .where(eq(s.allocations.id, reservation.id));
      await writeEvent(tx, actor.id, "reservation_cancelled", reservation.assetId, {
        reservationId: reservation.id,
        proposalId: proposal.id,
        requestId: reservation.requestId,
      });
    }
    await tx
      .update(s.proposals)
      .set({
        status: custody.length ? "approved" : "cancelled",
        cancelReason: reason,
        updatedAt: new Date(),
        version: proposal.version + 1,
      })
      .where(eq(s.proposals.id, proposal.id));
    await writeEvent(tx, actor.id, "proposal_cancelled", null, {
      proposalId: proposal.id,
      reason,
      cancelledRequestIds,
      cancelRest: custody.length > 0,
    });
    if (custody.length) await closeCompletedProposal(tx, actor.id, proposal.id);
    return { id: proposal.id };
  });
}
