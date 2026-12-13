import type { Actor } from "../../../../common/transaction.server";
import { domainTransaction } from "../../../../common/transaction.server";
import type { Database } from "../../../../db/client.server";
import {
	type ReviewProposalInput,
	reviewProposalInput,
} from "../../core/models/proposal";
import { requireProposalVersion } from "../../core/rules/proposal-version";
import { addProposalLine } from "../use-cases/add-proposal-line/add-proposal-line.server";
import { approveProposal } from "../use-cases/approve-proposal/approve-proposal.server";
import { decideProposal } from "../use-cases/decide-proposal/decide-proposal.server";
import { extendProposalCustody } from "../use-cases/extend-proposal-custody/extend-proposal-custody.server";
import { handOverProposalConsumables } from "../use-cases/hand-over-proposal-consumables/hand-over-proposal-consumables.server";
import { linkProposalSite } from "../use-cases/link-proposal-site/link-proposal-site.server";
import { proposalRecordById } from "./proposal-access.server";
import { requireProposalAdmin } from "./proposal-authorization.server";
export async function reviewProposal(
	db: Database,
	actor: Actor,
	input: ReviewProposalInput,
) {
	const data = reviewProposalInput.parse(input);
	return domainTransaction(db, async (tx) => {
		await requireProposalAdmin(tx, actor);
		const proposal = await proposalRecordById(tx, actor, data.id);
		requireProposalVersion(proposal, data.version);
		if (data.action === "linkSite")
			await linkProposalSite(tx, actor, proposal, data);
		else if (data.action === "decide")
			await decideProposal(tx, actor, proposal, data);
		else if (data.action === "approve")
			await approveProposal(tx, actor, proposal, data);
		else if (data.action === "addLine")
			await addProposalLine(tx, actor, proposal, data);
		else if (data.action === "handover")
			await handOverProposalConsumables(tx, actor, proposal, data);
		else await extendProposalCustody(tx, actor, proposal, data);
		return { id: proposal.id };
	});
}
