import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import * as s from "../../../../../db/schema.ts";
import { proposalDraftContext } from "../../../../../testing/proposal-drafts.ts";
import { emptyProposalDraft } from "../../../core/rules/proposal-answers.ts";
import { readMyProposals } from "../read-my-proposals/read-my-proposals.server.ts";
import { readProposal } from "../read-proposal/read-proposal.server.ts";
import { submitProposal } from "../submit-proposal/submit-proposal.server.ts";
import { saveProposalDraft } from "./save-proposal-draft.server.ts";

describe("proposalDraftContext", () => {
  const context = proposalDraftContext();
  const { owner, admin, state, save } = context;
  it("saves and resumes incomplete drafts without inventing dates or creating a borrower", async () => {
    const input = emptyProposalDraft();
    input.answers.title = "A first idea";
    const saved = await save(input);
    const read = await readProposal(context.store.db, owner, saved.id);
    expect(read.editState).toEqual(input);
    expect(read.proposal).toMatchObject({
      status: "draft",
      collectOn: null,
      returnBy: null,
    });
    expect(await context.store.db.select().from(s.people)).toEqual([]);
    await expect(submitProposal(context.store.db, owner, saved)).rejects.toThrow();
    expect((await readMyProposals(context.store.db, owner))[0]).toMatchObject({
      title: "A first idea",
      collectOn: "",
      sites: 1,
    });
  });

  it("retries an identical save idempotently and rejects stale or cross-owner updates", async () => {
    const input = state();
    const saved = await save(input);
    const retry = await saveProposalDraft(context.store.db, owner, {
      id: saved.id,
      version: null,
      state: input,
    });
    expect(retry).toEqual(saved);
    input.answers.aim = "Compare two temperature treatments";
    const updated = await saveProposalDraft(context.store.db, owner, {
      ...saved,
      state: input,
    });
    expect(updated.version).toBe(2);
    input.answers.title = "A stale window";
    await expect(
      saveProposalDraft(context.store.db, owner, { ...saved, state: input }),
    ).rejects.toThrow("another window");
    expect((await readProposal(context.store.db, owner, saved.id)).proposal.title).toBe(
      "Canopy heat response",
    );
  });

  it("validates experiment paths on every draft save and exposes legacy invalid URLs only as text", async () => {
    const input = state();
    const saved = await save(input);
    for (const url of [
      "https://example.invalid/not-openjii",
      "https://openjii.org/about",
      "https://openjii.org/experiments/",
      "https://openjii.org/experiments/123",
      "https://openjii.org/en-US/experiments/123/data",
      "https://openjii.org/platform/experiments/",
      "https://openjii.org.evil.invalid/platform/experiments/123",
      "http://app.openjii.org/platform/experiments/123",
      "https://name@app.openjii.org/platform/experiments/123",
      "https://name:password@openjii.org/platform/experiments/123",
      "http://app.openjii.org/experiments/123",
      "https://name@app.openjii.org/experiments/123",
    ]) {
      input.answers.experimentUrl = url;
      await expect(
        saveProposalDraft(context.store.db, owner, { ...saved, state: input }),
      ).rejects.toThrow();
      await expect(save(input)).rejects.toThrow();
      expect((await readProposal(context.store.db, owner, saved.id)).proposal.experimentUrl).toBe(
        "",
      );
      await context.store.db
        .update(s.proposals)
        .set({ experimentUrl: url, draftState: input })
        .where(eq(s.proposals.id, saved.id));
      const legacy = await readProposal(context.store.db, admin, saved.id);
      expect(legacy.experimentLink).toBeNull();
      expect(legacy.proposal.experimentUrl).toBe(url);
      expect(legacy.editState.answers.experimentUrl).toBe(url);
      await context.store.db
        .update(s.proposals)
        .set({ experimentUrl: "", draftState: state() })
        .where(eq(s.proposals.id, saved.id));
    }
    for (const url of [
      "https://openjii.org/platform/experiments/123",
      "https://openjii.org/en-US/platform/experiments/123",
      "https://openjii.org/en-US/platform/experiments/123/data",
      "https://app.openjii.org/en-US/platform/experiments/123/data",
    ]) {
      input.answers.experimentUrl = url;
      const latest = await readProposal(context.store.db, owner, saved.id);
      await saveProposalDraft(context.store.db, owner, {
        id: saved.id,
        version: latest.proposal.version,
        state: input,
      });
      expect((await readProposal(context.store.db, owner, saved.id)).experimentLink).toBe(url);
    }
  });
});
