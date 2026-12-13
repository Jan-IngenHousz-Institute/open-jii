import { getTableColumns, getTableName } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";

import * as s from "../../../../db/schema.ts";

// Every text, text-array, JSON and user-FK column needs an explicit policy.
// `structural` is reserved for controlled nonpersonal values, never free text.
export type SeedPrivacyPolicy = "actor" | "structural" | "protected" | "text" | "text-array";
function registration<T extends PgTable>(
  table: T,
  fields: Partial<Record<keyof T["_"]["columns"], SeedPrivacyPolicy>>,
) {
  const columns = getTableColumns(table);
  return {
    table,
    name: getTableName(table),
    fields: Object.fromEntries(
      Object.entries(fields).map(([key, policy]) => [columns[key].name, policy]),
    ) as Record<string, SeedPrivacyPolicy>,
  };
}
const authored = { organizationId: "structural", actorId: "actor" } as const;
export const authoredSeedTables = [
  s.seedLotGenotypeAssignments,
  s.seedHarvests,
  s.seedLotParents,
  s.seedGenotypes,
  s.seedLots,
  s.seedPackets,
  s.seedPlaces,
  s.seedEvents,
  s.seedCommands,
  s.seedStockMovements,
  s.seedImports,
  s.seedTrials,
  s.seedPlots,
  s.seedSowingDrafts,
  s.seedSowings,
  s.seedSowingCancellations,
  s.seedMetadataExports,
  s.seedObservationTypes,
  s.seedObservationTypeVersions,
  s.seedObservations,
];
export const seedPrivacyRegistry = [
  registration(s.seedLotGenotypeAssignments, { ...authored }),
  registration(s.seedHarvests, {
    ...authored,
    kind: "structural",
    stockUnit: "structural",
  }),
  registration(s.seedLotParents, { ...authored, role: "structural" }),
  registration(s.seedMetadataExports, { ...authored, fieldKeys: "structural" }),
  registration(s.seedObservationTypes, {
    ...authored,
    builtinKey: "structural",
  }),
  registration(s.seedObservationTypeVersions, {
    ...authored,
    name: "text",
    valueKind: "structural",
    unit: "protected",
  }),
  registration(s.seedObservations, {
    ...authored,
    method: "text",
    value: "protected",
    reason: "text",
  }),
  registration(s.seedCollections, {
    organizationId: "structural",
    name: "text",
  }),
  registration(s.seedCounters, {
    organizationId: "structural",
    kind: "structural",
  }),
  registration(s.seedGenotypes, {
    ...authored,
    code: "protected",
    name: "text",
    aliases: "text-array",
    sourceReference: "protected",
  }),
  registration(s.seedLots, {
    ...authored,
    code: "protected",
    originTrial: "protected",
    originSite: "text",
    originPlot: "protected",
    originReplicate: "protected",
    agreementSummary: "text",
    agreementUrl: "protected",
    status: "structural",
  }),
  registration(s.seedPackets, {
    ...authored,
    code: "protected",
    labelCode: "protected",
    stockUnit: "structural",
  }),
  registration(s.seedPlaces, { ...authored, name: "text", kind: "structural" }),
  registration(s.seedEvents, {
    ...authored,
    kind: "structural",
    reason: "text",
    payload: "protected",
  }),
  registration(s.seedCommands, {
    ...authored,
    kind: "structural",
    payloadHash: "structural",
    result: "protected",
  }),
  registration(s.seedImports, {
    ...authored,
    digest: "structural",
    formatVersion: "structural",
    rowIds: "protected",
  }),
  registration(s.seedStockMovements, {
    ...authored,
    kind: "structural",
    unit: "structural",
    reason: "text",
  }),

  registration(s.seedTrials, {
    ...authored,
    code: "protected",
    name: "text",
    season: "text",
    site: "text",
    experimentReference: "protected",
  }),
  registration(s.seedPlots, {
    ...authored,
    identifier: "protected",
    replicate: "protected",
  }),
  registration(s.seedSowingDrafts, { ...authored, stockUnit: "structural" }),
  registration(s.seedSowings, { ...authored, stockUnit: "structural" }),
  registration(s.seedSowingCancellations, { ...authored, reason: "text" }),
];
