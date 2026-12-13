import { randomUUID } from "node:crypto";
import { afterEach, beforeEach } from "vitest";

import * as s from "../db/schema.ts";
import { bootstrapTypes } from "../modules/equipment/application/use-cases/bootstrap-instrument-types/bootstrap-instrument-types.server.ts";
import { bootstrapKitRules } from "../modules/equipment/application/use-cases/bootstrap-kit-rules/bootstrap-kit-rules.server.ts";
import { previewProposal } from "../modules/equipment/application/use-cases/preview-proposal/preview-proposal.server.ts";
import { saveProposalDraft } from "../modules/equipment/application/use-cases/save-proposal-draft/save-proposal-draft.server.ts";
import type { ProposalDraftState } from "../modules/equipment/core/models/proposal.ts";
import { emptyProposalDraft } from "../modules/equipment/core/rules/proposal-answers.ts";
import { testDatabase } from "./database.ts";
export function proposalDraftContext() {
  let store: Awaited<ReturnType<typeof testDatabase>>;
  const owner = { id: "proposal-researcher", role: "user" };
  const other = { id: "other-researcher", role: "user" };
  const admin = { id: "proposal-admin", role: "admin" };
  const year = new Date().getUTCFullYear() + 2;
  function state(): ProposalDraftState {
    const draft = emptyProposalDraft("ambyte");
    Object.assign(draft.answers, {
      title: "Canopy heat response",
      aim: "Compare heated and control plots",
      setting: "field",
      collectOn: `${year}-03-01`,
      returnBy: `${year}-03-08`,
    });
    Object.assign(draft.answers.sites[0], {
      name: "North",
      place: "Field station",
      plots: "8",
      continuousPlots: "4",
      mainsNearby: false,
      internet: "none",
      mobile: "good",
      exposed: true,
      shaded: false,
    });
    return draft;
  }
  async function save(input = state(), actor = owner) {
    return saveProposalDraft(store.db, actor, {
      id: randomUUID(),
      version: null,
      state: input,
    });
  }
  async function ready(input = state(), actor = owner) {
    const kit = await previewProposal(store.db, actor, input);
    input.suggestionFingerprint = kit.fingerprint;
    return { saved: await save(input, actor), input, kit };
  }
  beforeEach(async () => {
    store = await testDatabase(5, true);
    await bootstrapTypes(store.db);
    await bootstrapKitRules(store.db);
    await store.db.insert(s.user).values(
      [owner, other, admin].map((actor) => ({
        ...actor,
        name: actor.id,
        email: `${actor.id}@example.invalid`,
        emailVerified: true,
        accessStatus: "approved",
      })),
    );
  });
  afterEach(async () => {
    await store?.dispose();
  });
  return {
    get store() {
      return store;
    },
    owner,
    other,
    admin,
    year,
    state,
    save,
    ready,
  };
}
