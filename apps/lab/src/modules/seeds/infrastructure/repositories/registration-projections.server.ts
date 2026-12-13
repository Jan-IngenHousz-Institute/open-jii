import * as s from "../../../../db/schema.ts";

// Explicit browser projections: audit actors and tenancy stay on the server.
export const genotypeFields = {
  id: s.seedGenotypes.id,
  code: s.seedGenotypes.code,
  name: s.seedGenotypes.name,
  aliases: s.seedGenotypes.aliases,
  sourceReference: s.seedGenotypes.sourceReference,
};
export const lotFields = {
  id: s.seedLots.id,
  code: s.seedLots.code,
  genotypeId: s.seedLots.genotypeId,
  originTrial: s.seedLots.originTrial,
  originYear: s.seedLots.originYear,
  originSite: s.seedLots.originSite,
  originPlot: s.seedLots.originPlot,
  originReplicate: s.seedLots.originReplicate,
  agreementSummary: s.seedLots.agreementSummary,
  agreementUrl: s.seedLots.agreementUrl,
};
export const packetFields = {
  id: s.seedPackets.id,
  code: s.seedPackets.code,
  stockUnit: s.seedPackets.stockUnit,
  balance: s.seedPackets.balance,
  placeId: s.seedPackets.placeId,
};
