import type { z } from "zod";

import { proposalAnswers, proposalDraftState } from "../models/proposal.ts";
import type {
  ProposalAnswers,
  ProposalDraftState,
  proposalInstrument,
} from "../models/proposal.ts";
export function emptyProposalDraft(
  instrument?: z.infer<typeof proposalInstrument>,
): ProposalDraftState {
  return {
    answers: {
      title: "",
      aim: "",
      setting: "",
      experimentUrl: "",
      projectId: "",
      collectOn: "",
      returnBy: "",
      measure:
        instrument === "multispeq"
          ? "spot"
          : instrument === "minipar"
            ? "other"
            : instrument
              ? "continuous"
              : "",
      otherMeasurement: instrument === "minipar" ? "MiniPAR" : "",
      text: "",
      sites: [
        {
          key: "site-1",
          name: "",
          place: "",
          plots: "1",
          continuousPlots: instrument === "ambyte" || instrument === "ambit" ? "1" : "0",
          spotPeople: "1",
          mainsNearby: null,
          internet: "",
          mobile: "",
          exposed: null,
          shaded: null,
          sameScale: false,
          sameConditions: false,
        },
      ],
    },
    edits: [],
    suggestionFingerprint: "",
  };
}
const draftNumber = (value: string) => (/^\d+$/.test(value) ? Number(value) : Number.NaN);
export function completeProposalAnswers(state: ProposalDraftState): ProposalAnswers {
  const raw = proposalDraftState.parse(state).answers;
  const first = raw.sites[0];
  return proposalAnswers.parse({
    ...raw,
    projectId: raw.projectId || null,
    sites: raw.sites.map((site, index) => {
      const scale = index > 0 && site.sameScale ? first : site;
      const conditions = index > 0 && site.sameConditions ? first : site;
      const indoor = raw.setting === "lab" || raw.setting === "growth_chamber";
      return {
        ...site,
        plots: draftNumber(scale.plots),
        continuousPlots: draftNumber(scale.continuousPlots),
        spotPeople: draftNumber(scale.spotPeople),
        mainsNearby: indoor ? true : conditions.mainsNearby,
        internet: raw.setting === "lab" ? "institute_wifi" : conditions.internet,
        mobile: indoor ? "good" : conditions.mobile,
        exposed: indoor ? false : conditions.exposed,
        shaded: indoor ? false : conditions.shaded,
      };
    }),
  });
}
