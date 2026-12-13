import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import * as s from "../../../../../db/schema.ts";
import { proposalDraftContext } from "../../../../../testing/proposal-drafts.ts";
import { cancelOwnProposal } from "../cancel-own-proposal/cancel-own-proposal.server.ts";
import { readProposal } from "../read-proposal/read-proposal.server.ts";
import { saveProposalDraft } from "../save-proposal-draft/save-proposal-draft.server.ts";
import { submitProposal } from "../submit-proposal/submit-proposal.server.ts";
import { copyOwnProposal } from "./copy-own-proposal.server.ts";

describe("proposalDraftContext", () => {
  const context = proposalDraftContext();
  const { owner, state, ready } = context;
  it("copies a declined proposal into an independent draft and cancels only editable open states", async () => {
    const original = await ready();
    const submitted = await submitProposal(context.store.db, owner, original.saved);
    await context.store.db
      .update(s.proposals)
      .set({ status: "declined", decisionReason: "No kits available" })
      .where(eq(s.proposals.id, submitted.id));
    const copy = await copyOwnProposal(context.store.db, owner, submitted.id);
    const read = await readProposal(context.store.db, owner, copy.id);
    expect(copy.id).not.toBe(submitted.id);
    expect(read.proposal.status).toBe("draft");
    expect(read.editState.answers.title).toBe(original.input.answers.title);
    expect(read.editState.suggestionFingerprint).toBe("");
    await cancelOwnProposal(context.store.db, owner, copy);
    await expect(
      saveProposalDraft(context.store.db, owner, { ...copy, state: state() }),
    ).rejects.toThrow("Only drafts");
    await expect(
      cancelOwnProposal(context.store.db, owner, {
        id: submitted.id,
        version: submitted.version,
      }),
    ).rejects.toThrow("cannot be cancelled");
  });
});
