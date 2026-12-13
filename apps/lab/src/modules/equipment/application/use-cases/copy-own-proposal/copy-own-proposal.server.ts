import { randomUUID } from "node:crypto";

import type { Actor } from "../../../../../common/transaction.server.ts";
import { domainTransaction } from "../../../../../common/transaction.server.ts";
import type { Database } from "../../../../../db/client.server.ts";
import * as s from "../../../../../db/schema.ts";
import { isOpenProposalActor } from "../../../../identity/infrastructure/better-auth/open-proposals.server.ts";
import { proposalDraftProjection, proposalEditState } from "../../../core/rules/proposal-draft.ts";
import { readProposalConfiguration } from "../../../infrastructure/repositories/proposal-configuration.repository.server.ts";
import { readProposalContents } from "../../../infrastructure/repositories/proposal-contents.repository.server.ts";
import { proposalRecordById } from "../../services/proposal-access.server.ts";
import { nextProposalReference } from "../../services/proposal-reference.server.ts";
import { writeEvent } from "../../services/register-events.server.ts";
export async function copyOwnProposal(db: Database, actor: Actor, sourceId: string) {
  return domainTransaction(db, async (tx) => {
    const source = await proposalRecordById(tx, actor, sourceId, true);
    if (source.status !== "declined")
      throw new Error("Only a declined proposal can be copied into a new draft");
    const state = proposalEditState(source, await readProposalContents(tx, source));
    state.suggestionFingerprint = "";
    if (isOpenProposalActor(actor)) state.answers.projectId = "";
    const id = randomUUID();
    const { parameters } = await readProposalConfiguration(tx);
    if (!parameters)
      throw new Error(
        "Kit parameters haven't been set up. Ask the equipment team to configure them before continuing.",
      );
    const [created] = await tx
      .insert(s.proposals)
      .values({
        ...proposalDraftProjection(state),
        id,
        reference: await nextProposalReference(tx),
        requesterUserId: actor.id,
        draftState: state,
        suggestionParameters: parameters,
      })
      .returning();
    await writeEvent(tx, actor.id, "proposal_draft_created", null, {
      proposalId: id,
      reference: created.reference,
      copiedFrom: source.id,
      version: created.version,
    });
    return { id, reference: created.reference, version: created.version };
  });
}
