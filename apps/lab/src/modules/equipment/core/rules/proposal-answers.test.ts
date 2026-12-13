import { describe, expect, it } from "vitest";

import { proposalDraftContext } from "../../../../testing/proposal-drafts.ts";
import { completeProposalAnswers, emptyProposalDraft } from "./proposal-answers.ts";

describe("proposalDraftContext", () => {
  const context = proposalDraftContext();
  const { state } = context;
  it("prefills each product entry and copies scale and conditions without changing hidden indoor assumptions", () => {
    for (const instrument of ["ambyte", "ambit", "multispeq", "minipar"] as const)
      expect(emptyProposalDraft(instrument).answers).toMatchObject({
        measure:
          instrument === "multispeq" ? "spot" : instrument === "minipar" ? "other" : "continuous",
        otherMeasurement: instrument === "minipar" ? "MiniPAR" : "",
      });
    const input = state();
    input.answers.sites.push({
      ...input.answers.sites[0],
      key: "site-2",
      plots: "1",
      continuousPlots: "0",
      internet: "other_wifi",
      sameScale: true,
      sameConditions: true,
    });
    expect(completeProposalAnswers(input).sites[1]).toMatchObject({
      plots: 8,
      continuousPlots: 4,
      internet: "none",
    });
    input.answers.setting = "lab";
    expect(completeProposalAnswers(input).sites[0]).toMatchObject({
      mainsNearby: true,
      internet: "institute_wifi",
      exposed: false,
    });
    input.answers.setting = "growth_chamber";
    expect(completeProposalAnswers(input).sites[0]).toMatchObject({
      mainsNearby: true,
      internet: "none",
      exposed: false,
    });
  });
});
