import { eq } from "drizzle-orm";
import { isDeepStrictEqual } from "node:util";
import type { z } from "zod";

import type { Actor } from "../../../../../common/transaction.server.ts";
import { domainTransaction } from "../../../../../common/transaction.server.ts";
import type { Database } from "../../../../../db/client.server.ts";
import * as s from "../../../../../db/schema.ts";
import { experimentUrl, saveProposalDraftInput } from "../../../core/models/proposal.ts";
import { proposalDraftProjection } from "../../../core/rules/proposal-draft.ts";
import { requireProposalTeamSites } from "../../../core/rules/proposal-sites.ts";
import { requireProposalVersion } from "../../../core/rules/proposal-version.ts";
import { readProposalConfiguration } from "../../../infrastructure/repositories/proposal-configuration.repository.server.ts";
import { readProposalContents } from "../../../infrastructure/repositories/proposal-contents.repository.server.ts";
import {
  requireProposalActor,
  requireProposalProjectSelection,
} from "../../services/proposal-authorization.server.ts";
import { nextProposalReference } from "../../services/proposal-reference.server.ts";
import { writeEvent } from "../../services/register-events.server.ts";
export async function saveProposalDraft(
  db: Database,
  actor: Actor,
  input: z.input<typeof saveProposalDraftInput>,
) {
  const data = saveProposalDraftInput.parse(input);
  experimentUrl.parse(data.state.answers.experimentUrl);
  return domainTransaction(db, async (tx) => {
    await requireProposalActor(tx, actor);
    requireProposalProjectSelection(actor, data.state.answers.projectId);
    const [existing] = await tx.select().from(s.proposals).where(eq(s.proposals.id, data.id));
    if (existing && existing.requesterUserId !== actor.id)
      throw new Error("Proposal was not found");
    if (existing && !["draft", "changes_requested"].includes(existing.status))
      throw new Error("Only drafts and proposals awaiting changes can be edited");

    if (existing?.status === "changes_requested") {
      const saved = await readProposalContents(tx, existing);
      requireProposalTeamSites(saved, data.state.answers.sites);
    }
    if (existing && isDeepStrictEqual(existing.draftState, data.state))
      return {
        id: existing.id,
        reference: existing.reference,
        version: existing.version,
      };
    if (existing) requireProposalVersion(existing, data.version ?? 0);
    else if (data.version !== null) throw new Error("Proposal was not found");
    const { parameters } = await readProposalConfiguration(tx);
    if (!parameters)
      throw new Error(
        "Kit parameters haven't been set up. Ask the equipment team to configure them before continuing.",
      );
    const values = { draftState: data.state, updatedAt: new Date() };
    const [saved] = existing
      ? await tx
          .update(s.proposals)
          .set({
            ...values,
            ...(existing.status === "draft"
              ? {
                  ...proposalDraftProjection(data.state),
                  draftReminderAt: null,
                }
              : {}),
            version: existing.version + 1,
          })
          .where(eq(s.proposals.id, existing.id))
          .returning()
      : await tx
          .insert(s.proposals)
          .values({
            ...proposalDraftProjection(data.state),
            ...values,
            id: data.id,
            reference: await nextProposalReference(tx),
            requesterUserId: actor.id,
            suggestionParameters: parameters,
          })
          .returning();
    await writeEvent(
      tx,
      actor.id,
      existing ? "proposal_draft_saved" : "proposal_draft_created",
      null,
      {
        proposalId: saved.id,
        reference: saved.reference,
        version: saved.version,
      },
    );
    return { id: saved.id, reference: saved.reference, version: saved.version };
  });
}
