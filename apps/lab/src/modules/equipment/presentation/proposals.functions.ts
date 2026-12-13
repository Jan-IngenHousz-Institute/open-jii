import { createServerFn } from "@tanstack/react-start";

import { database } from "../../../db/client.server.ts";
import { createOpenProposalActor } from "../../identity/infrastructure/better-auth/open-proposals.server.ts";
import {
  ensureAdmin,
  ensureOpenSession,
  ensureOpenSessionWithAdministration,
} from "../../identity/presentation/auth.functions.ts";
import { reviewProposal } from "../application/services/proposal-review.server.ts";
import { cancelOwnProposal } from "../application/use-cases/cancel-own-proposal/cancel-own-proposal.server.ts";
import { copyOwnProposal } from "../application/use-cases/copy-own-proposal/copy-own-proposal.server.ts";
import { postProposalMessage } from "../application/use-cases/post-proposal-message/post-proposal-message.server.ts";
import { previewProposal } from "../application/use-cases/preview-proposal/preview-proposal.server.ts";
import { readMyProposals } from "../application/use-cases/read-my-proposals/read-my-proposals.server.ts";
import { readOpenProposal } from "../application/use-cases/read-open-proposal/read-open-proposal.server.ts";
import { readProposalCatalogue } from "../application/use-cases/read-proposal-catalogue/read-proposal-catalogue.server.ts";
import { readProposalQueue } from "../application/use-cases/read-proposal-queue/read-proposal-queue.server.ts";
import { readProposal } from "../application/use-cases/read-proposal/read-proposal.server.ts";
import { saveProposalDraft } from "../application/use-cases/save-proposal-draft/save-proposal-draft.server.ts";
import { submitProposal } from "../application/use-cases/submit-proposal/submit-proposal.server.ts";
import type { ProposalPreview } from "../core/models/proposal-preview.ts";
import {
  cancelProposalInput,
  proposalDraftState,
  proposalIdentityInput,
  proposalMessageInput,
  reviewProposalInput,
  saveProposalDraftInput,
  submitProposalInput,
} from "../core/models/proposal.ts";

// Administration is asked for only where an administrator may act on another
// person's proposal; it still needs live JII membership.
async function requester(administration = false) {
  const session = administration
    ? await ensureOpenSessionWithAdministration()
    : await ensureOpenSession();
  const open = session.user.accessStatus !== "approved";
  return {
    open,
    actor: open ? await createOpenProposalActor(database().db, session) : session.user,
  };
}
export const getProposalCatalogue = createServerFn({ method: "GET" }).handler(async () => {
  const { actor, open } = await requester();
  const data = await readProposalCatalogue(database().db, actor);
  if (!open) return data;
  return {
    openAccess: true as const,
    types: data.types,
    parameters: data.parameters,
    projects: [],
    consumables: data.consumables.map(({ key, name, active }) => ({
      key,
      name,
      active,
    })),
  };
});
export const getMyProposals = createServerFn({ method: "GET" }).handler(async () => {
  const { actor } = await requester();
  return readMyProposals(database().db, actor);
});
export const getProposal = createServerFn({ method: "GET" })
  .validator(proposalIdentityInput)
  .handler(async ({ data }) => {
    const { actor, open } = await requester(true);
    return open
      ? readOpenProposal(database().db, actor, data.id)
      : readProposal(database().db, actor, data.id);
  });
export const getProposalPreview = createServerFn({ method: "POST" })
  .validator(proposalDraftState)
  .handler(async ({ data }): Promise<ProposalPreview> => {
    const { actor } = await requester();
    return previewProposal(database().db, actor, data);
  });
export const saveDraft = createServerFn({ method: "POST" })
  .validator(saveProposalDraftInput)
  .handler(async ({ data }) => {
    const { actor } = await requester();
    return saveProposalDraft(database().db, actor, data);
  });
export const submitDraft = createServerFn({ method: "POST" })
  .validator(submitProposalInput)
  .handler(async ({ data }) => {
    const { actor, open } = await requester();
    const result = await submitProposal(database().db, actor, data);
    if (open) console.info(JSON.stringify({ event: "equipment.proposals.open.submitted" }));
    return result;
  });
export const cancelProposal = createServerFn({ method: "POST" })
  .validator(cancelProposalInput)
  .handler(async ({ data }) => {
    const { actor } = await requester(true);
    return cancelOwnProposal(database().db, actor, data);
  });
export const copyProposal = createServerFn({ method: "POST" })
  .validator(proposalIdentityInput)
  .handler(async ({ data }) => {
    const { actor } = await requester();
    return copyOwnProposal(database().db, actor, data.id);
  });

export const getProposalQueue = createServerFn({ method: "GET" }).handler(async () => {
  const session = await ensureAdmin();
  return readProposalQueue(database().db, session.user);
});
export const reviewDeploymentProposal = createServerFn({ method: "POST" })
  .validator(reviewProposalInput)
  .handler(async ({ data }) => {
    const session = await ensureAdmin();
    return reviewProposal(database().db, session.user, data);
  });
export const sendProposalMessage = createServerFn({ method: "POST" })
  .validator(proposalMessageInput)
  .handler(async ({ data }) => {
    const { actor } = await requester(true);
    return postProposalMessage(database().db, actor, data);
  });
