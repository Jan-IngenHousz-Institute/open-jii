import * as s from "../../../../db/schema.ts";

// Browser reads select only the fields needed by the trial UI. Tenant/actor
// identity and command receipts remain internal to the scoped service.
export const trialFields = {
  id: s.seedTrials.id,
  code: s.seedTrials.code,
  name: s.seedTrials.name,
  season: s.seedTrials.season,
  site: s.seedTrials.site,
  experimentReference: s.seedTrials.experimentReference,
  createdAt: s.seedTrials.createdAt,
};
