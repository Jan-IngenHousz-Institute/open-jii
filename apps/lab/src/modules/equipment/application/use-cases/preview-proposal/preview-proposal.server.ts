import type { Actor } from "../../../../../common/transaction.server";
import type { Database } from "../../../../../db/client.server";
import {
	type ProposalDraftState,
	proposalDraftState,
} from "../../../core/models/proposal";
import type { ProposalPreview } from "../../../core/models/proposal-preview";
import {
	requireProposalActor,
	requireProposalProjectSelection,
} from "../../services/proposal-authorization.server";
import { buildProposalPreview } from "../../services/proposal-suggestions.server";
export async function previewProposal(
	db: Database,
	actor: Actor,
	input: ProposalDraftState,
): Promise<ProposalPreview> {
	await requireProposalActor(db, actor);
	const state = proposalDraftState.parse(input);
	requireProposalProjectSelection(actor, state.answers.projectId);
	return (await buildProposalPreview(db, state)).kit;
}
