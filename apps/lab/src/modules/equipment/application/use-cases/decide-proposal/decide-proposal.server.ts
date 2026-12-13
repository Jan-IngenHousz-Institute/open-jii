import { eq } from "drizzle-orm";

import type { Actor, Transaction } from "../../../../../common/transaction.server.ts";
import * as s from "../../../../../db/schema.ts";
import type { ProposalRecord, ReviewProposalData } from "../../../core/models/proposal.ts";
import { writeProposalMessage } from "../../services/proposal-messages.server.ts";
import { writeEvent } from "../../services/register-events.server.ts";
export async function decideProposal(
  tx: Transaction,
  actor: Actor,
  proposal: ProposalRecord,
  data: Extract<ReviewProposalData, { action: "decide" }>,
) {
  if (proposal.status !== "submitted") throw new Error("Only submitted proposals can be decided");
  const msg = await writeProposalMessage(
    tx,
    actor,
    proposal.id,
    data.reason,
    undefined,
    null,
    false,
  );
  await tx
    .update(s.proposals)
    .set({
      status: data.decision,
      decisionReason: data.reason,
      decidedBy: actor.id,
      decidedAt: new Date(),
      version: proposal.version + 1,
      updatedAt: new Date(),
    })
    .where(eq(s.proposals.id, proposal.id));
  await writeEvent(tx, actor.id, `proposal_${data.decision}`, null, {
    proposalId: proposal.id,
    messageId: msg.id,
    reason: data.reason,
  });
}
