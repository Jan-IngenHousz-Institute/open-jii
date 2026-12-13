import { eq } from "drizzle-orm";

import type { Actor, Transaction } from "../../../../../common/transaction.server.ts";
import * as s from "../../../../../db/schema.ts";
import type { ProposalRecord, ReviewProposalData } from "../../../core/models/proposal.ts";
import { proposalCapacityWarnings } from "../../services/proposal-capacity.server.ts";
import { resolveProposalRequester } from "../../services/proposal-requester.server.ts";
import { createApprovedProposalRequest } from "../../services/proposal-requests.server.ts";
import { writeEvent } from "../../services/register-events.server.ts";
export async function approveProposal(
  tx: Transaction,
  actor: Actor,
  proposal: ProposalRecord,
  data: Extract<ReviewProposalData, { action: "approve" }>,
) {
  if (proposal.status !== "submitted") throw new Error("Only submitted proposals can be approved");
  const lines = await tx
    .select()
    .from(s.proposalLines)
    .where(eq(s.proposalLines.proposalId, proposal.id));
  if (
    data.lines.length !== lines.length ||
    new Set(data.lines.map((l) => l.id)).size !== lines.length ||
    data.lines.some((l) => !lines.some((row) => row.id === l.id))
  )
    throw new Error("Review every proposal line exactly once");
  const decisions = lines.map((line) => {
    const decision = data.lines.find((row) => row.id === line.id);
    if (!decision) throw new Error("Review every line");
    return { ...line, ...decision };
  });
  for (const line of decisions)
    if (line.quantity !== line.requestedQuantity && !line.note)
      throw new Error("Give a note for each changed quantity, including zero");
  const warnings = await proposalCapacityWarnings(tx, proposal, decisions);
  if (warnings.length && !data.capacityAcknowledged)
    throw new Error("Capacity is short. Acknowledge the warning to approve these quantities");
  const projectId = data.projectId === undefined ? proposal.projectId : data.projectId;
  if (projectId) {
    const [project] = await tx
      .select({ id: s.projects.id })
      .from(s.projects)
      .where(eq(s.projects.id, projectId));
    if (!project) throw new Error("Choose an existing register project");
  }
  let requesterPersonId = proposal.requesterPersonId;
  if (!requesterPersonId) {
    const [requester] = await tx
      .select()
      .from(s.user)
      .where(eq(s.user.id, proposal.requesterUserId));
    const [closed] = await tx
      .select()
      .from(s.accountClosures)
      .where(eq(s.accountClosures.userId, proposal.requesterUserId));
    if (
      !requester ||
      requester.banned ||
      closed ||
      !requester.emailVerified ||
      !["pending", "approved"].includes(requester.accessStatus)
    )
      throw new Error("This requester cannot receive a proposal loan");
    requesterPersonId = await resolveProposalRequester(tx, requester, actor.id);
  }
  const requests: string[] = [],
    reservations: string[] = [];
  for (const line of decisions) {
    const result = await createApprovedProposalRequest(
      tx,
      actor,
      { ...proposal, requesterPersonId, projectId },
      line,
      line.quantity,
      line.tags,
    );
    if (result.requestId) requests.push(result.requestId);
    reservations.push(...result.reservations);
    await tx
      .update(s.proposalLines)
      .set({
        approvedQuantity: line.quantity,
        teamNote: line.note || line.teamNote,
        requestId: result.requestId,
      })
      .where(eq(s.proposalLines.id, line.id));
  }
  const withChanges = decisions.some(
    (line) => !line.adminAdded && line.quantity !== line.requestedQuantity,
  );
  await tx
    .update(s.proposals)
    .set({
      status: "approved",
      requesterPersonId,
      projectId,
      decidedBy: actor.id,
      decidedAt: new Date(),
      decisionReason: null,
      version: proposal.version + 1,
      updatedAt: new Date(),
    })
    .where(eq(s.proposals.id, proposal.id));
  await writeEvent(tx, actor.id, "proposal_approved", null, {
    proposalId: proposal.id,
    withChanges,
    ...(data.projectId === undefined ? {} : { projectId, previousProjectId: proposal.projectId }),
    lines: decisions.map((l) => ({
      id: l.id,
      itemName: l.itemName,
      requested: l.requestedQuantity,
      approved: l.quantity,
      note: l.note,
    })),
    requestIds: requests,
    reservationIds: reservations,
    capacityAcknowledged: data.capacityAcknowledged,
    capacityWarnings: warnings,
  });
}
