import type { Actor } from "../../../../../common/transaction.server.ts";
import type { Database } from "../../../../../db/client.server.ts";
import type { ProposalPreview } from "../../../core/models/proposal-preview.ts";
import { proposalDraftState } from "../../../core/models/proposal.ts";
import type { ProposalDraftState } from "../../../core/models/proposal.ts";
import {
  requireProposalActor,
  requireProposalProjectSelection,
} from "../../services/proposal-authorization.server.ts";
import { buildProposalPreview } from "../../services/proposal-suggestions.server.ts";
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
