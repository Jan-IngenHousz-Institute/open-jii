import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import * as s from "../../../../../db/schema.ts";
import { proposalDraftContext } from "../../../../../testing/proposal-drafts.ts";
import { readProposal } from "../read-proposal/read-proposal.server.ts";
import { submitProposal } from "../submit-proposal/submit-proposal.server.ts";
import { previewProposal } from "./preview-proposal.server.ts";

describe("proposalDraftContext", () => {
  const context = proposalDraftContext();
  const { owner, state, save, ready } = context;
  it("passes only active mapped rules into the engine and flags missing mappings", async () => {
    for (const key of ["rule_6", "rule_10"])
      await context.store.db
        .update(s.kitRules)
        .set({
          active: false,
          assetTypeKey: null,
          unmappedTypeKey: "battery_pack",
          mappingIssue: "Map the existing battery type",
        })
        .where(eq(s.kitRules.key, key));
    const result = await previewProposal(context.store.db, owner, state());
    expect(result.lines.find((line) => line.itemKey === "battery_pack")).toBeUndefined();
    expect(result.notices).toContainEqual(
      expect.objectContaining({ ruleKey: "rule_6", team: true }),
    );
    const { saved } = await ready();
    await submitProposal(context.store.db, owner, saved);
  });

  it("keeps unanswered numeric scale fields distinct from zero", async () => {
    for (const field of ["plots", "continuousPlots", "spotPeople"] as const) {
      const input = state();
      input.answers.sites[0][field] = "";
      await expect(previewProposal(context.store.db, owner, input)).rejects.toThrow();
      const saved = await save(input);
      expect(
        (await readProposal(context.store.db, owner, saved.id)).editState.answers.sites[0][field],
      ).toBe("");
    }
  });
});
