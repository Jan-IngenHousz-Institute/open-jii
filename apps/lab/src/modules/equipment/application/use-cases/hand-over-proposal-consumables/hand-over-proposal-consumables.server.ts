import { and, eq } from "drizzle-orm";
import type {
	Actor,
	Transaction,
} from "../../../../../common/transaction.server.ts";
import * as s from "../../../../../db/schema.ts";
import type {
	ProposalRecord,
	ReviewProposalData,
} from "../../../core/models/proposal.ts";
import { closeCompletedProposal } from "../../services/proposal-lifecycle.server.ts";
import { touchProposal } from "../../services/proposal-revision.server.ts";
import { writeEvent } from "../../services/register-events.server.ts";
export async function handOverProposalConsumables(
	tx: Transaction,
	actor: Actor,
	proposal: ProposalRecord,
	data: Extract<ReviewProposalData, { action: "handover" }>,
) {
	if (proposal.status !== "approved" || proposal.cancelReason)
		throw new Error("Only approved consumables can be handed over");
	const [line] = await tx
		.select()
		.from(s.proposalLines)
		.where(
			and(
				eq(s.proposalLines.id, data.lineId),
				eq(s.proposalLines.proposalId, proposal.id),
			),
		);
	if (
		!line ||
		line.itemKind !== "consumable" ||
		!line.approvedQuantity ||
		line.handedOverAt
	)
		throw new Error("This line has no consumables awaiting handover");
	await tx
		.update(s.proposalLines)
		.set({ handedOverAt: new Date(), handedOverBy: actor.id })
		.where(eq(s.proposalLines.id, line.id));
	await touchProposal(tx, proposal);
	await writeEvent(tx, actor.id, "proposal_consumables_handed_over", null, {
		proposalId: proposal.id,
		lineId: line.id,
		quantity: line.approvedQuantity,
		itemName: line.itemName,
	});
	await closeCompletedProposal(tx, actor.id, proposal.id);
}
