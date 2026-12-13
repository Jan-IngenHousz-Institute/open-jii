import { z } from "zod";

import { experimentUrl, proposalDraftState } from "../models/proposal.ts";
import type { ProposalContents, ProposalDraftState, ProposalRecord } from "../models/proposal.ts";
import { emptyProposalDraft } from "./proposal-answers.ts";
export function proposalDraftProjection(state: ProposalDraftState) {
  const a = state.answers;
  let collectOn = z.iso.date().safeParse(a.collectOn).success ? a.collectOn : null;
  let returnBy = z.iso.date().safeParse(a.returnBy).success ? a.returnBy : null;
  if (collectOn && returnBy && returnBy < collectOn) {
    collectOn = null;
    returnBy = null;
  }
  return {
    title: a.title,
    aim: a.aim,
    setting: a.setting || ("lab" as const),
    experimentUrl: experimentUrl.parse(a.experimentUrl),
    projectId: a.projectId || null,
    collectOn,
    returnBy,
    measure: a.measure || ("other" as const),
    otherMeasurement: a.otherMeasurement,
    text: a.text,
  };
}
export function proposalEditState(
  proposal: ProposalRecord,
  saved: ProposalContents,
): ProposalDraftState {
  if (proposal.draftState) return proposalDraftState.parse(proposal.draftState);
  const state = emptyProposalDraft();
  state.answers = {
    title: proposal.title,
    aim: proposal.aim,
    setting: proposal.setting,
    experimentUrl: proposal.experimentUrl,
    projectId: proposal.projectId ?? "",
    collectOn: proposal.collectOn ?? "",
    returnBy: proposal.returnBy ?? "",
    measure: proposal.measure,
    otherMeasurement: proposal.otherMeasurement,
    text: proposal.text,
    sites: saved.sites.map((site) => ({
      ...site,
      plots: String(site.plots),
      continuousPlots: String(site.continuousPlots),
      spotPeople: String(site.spotPeople),
      sameScale: false,
      sameConditions: false,
    })),
  };
  state.edits = saved.lines
    .filter(
      (line) =>
        !line.adminAdded &&
        (line.requestedQuantity !== line.suggestedQuantity || !!line.researcherReason),
    )
    .map((line) => ({
      siteKey: line.siteKey,
      itemKind: line.itemKind,
      itemKey: line.itemKey,
      quantity: String(line.requestedQuantity),
      reason: line.researcherReason,
    }));
  return state;
}
