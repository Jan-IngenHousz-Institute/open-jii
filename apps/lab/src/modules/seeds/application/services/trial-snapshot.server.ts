import { asc, eq, inArray, sql } from "drizzle-orm";

import type { Transaction } from "../../../../common/transaction.server.ts";
import type { Database } from "../../../../db/client.server.ts";
import * as s from "../../../../db/schema.ts";
import { MAX_METADATA_PLOTS, metadataExclusionReasons } from "../../core/models/metadata.ts";
import type { SeedScope } from "../../core/models/seed-access.ts";
import { SeedError } from "../../core/models/seed-error.ts";
import type { SeedMetadataRow } from "../../infrastructure/adapters/metadata-workbook.server.ts";
import { seedTrialCsvLimits } from "../../infrastructure/adapters/trial-csv.server.ts";
import { seedWhere } from "../../infrastructure/repositories/seed-scope.server.ts";
import { seedTransactionState } from "./seed-store.server.ts";

// Both formats use this scoped join and the same all-history counts. The caller
// owns seedWrite's domain lock; no nested transaction or authority is created.
export async function requireSeedExportTrial(
  tx: Database | Transaction,
  scope: SeedScope,
  id: string,
) {
  const [trial] = await tx
    .select({ id: s.seedTrials.id, code: s.seedTrials.code })
    .from(s.seedTrials)
    .where(seedWhere(scope, s.seedTrials, eq(s.seedTrials.id, id)));
  if (!trial) throw new SeedError("Seed record was not found");
  return trial;
}
export async function readSeedTrialSnapshot(
  tx: Transaction,
  scope: SeedScope,
  trialId: string,
  includeHistory = false,
) {
  seedTransactionState(tx);
  const trial = await requireSeedExportTrial(tx, scope, trialId);
  const plots = await tx
    .select({
      id: s.seedPlots.id,
      identifier: s.seedPlots.identifier,
      replicate: s.seedPlots.replicate,
    })
    .from(s.seedPlots)
    .where(seedWhere(scope, s.seedPlots, eq(s.seedPlots.trialId, trialId)))
    .orderBy(asc(s.seedPlots.identifier), asc(s.seedPlots.id))
    .limit(MAX_METADATA_PLOTS + 1);
  if (plots.length > MAX_METADATA_PLOTS)
    throw new SeedError("This trial exceeds the metadata export limit.");
  const counts = plots.length
    ? await tx
        .select({
          plotId: s.seedSowings.plotId,
          count: sql<number>`count(*)::int`,
        })
        .from(s.seedSowings)
        .where(
          seedWhere(
            scope,
            s.seedSowings,
            inArray(
              s.seedSowings.plotId,
              plots.map((plot) => plot.id),
            ),
          ),
        )
        .groupBy(s.seedSowings.plotId)
    : [];
  const count = new Map(counts.map((row) => [row.plotId, row.count]));
  const eligible = plots.filter((plot) => count.get(plot.id) === 1);
  const excluded = plots
    .filter((plot) => count.get(plot.id) !== 1)
    .map((plot) => ({
      identifier: plot.identifier,
      reason:
        (count.get(plot.id) ?? 0) > 1
          ? metadataExclusionReasons.reused
          : metadataExclusionReasons.unconfirmed,
    }));
  const selected = includeHistory ? plots : eligible;
  const expected = includeHistory
    ? counts.reduce((sum, row) => sum + row.count, 0)
    : eligible.length;
  if (includeHistory && expected > seedTrialCsvLimits.rows)
    throw new SeedError("Trial CSV exceeds 20,000 rows. Export a smaller trial.");
  const facts = selected.length
    ? await tx
        .select({
          sowingId: s.seedSowings.id,
          packetId: s.seedPackets.id,
          packetCode: s.seedPackets.code,
          amount: s.seedSowings.amount,
          stockUnit: s.seedSowings.stockUnit,
          plotId: s.seedSowings.plotId,
          sowingDate: s.seedSowings.sownOn,
          cancelled: s.seedSowingCancellations.id,
          lotCode: s.seedLots.code,
          genotypeCode: s.seedGenotypes.code,
          genotype: s.seedGenotypes.name,
          originTrial: s.seedLots.originTrial,
          originYear: s.seedLots.originYear,
          originSite: s.seedLots.originSite,
          originPlot: s.seedLots.originPlot,
          originReplicate: s.seedLots.originReplicate,
        })
        .from(s.seedSowings)
        .innerJoin(
          s.seedPackets,
          seedWhere(scope, s.seedPackets, eq(s.seedPackets.id, s.seedSowings.packetId)),
        )
        .innerJoin(s.seedLots, seedWhere(scope, s.seedLots, eq(s.seedLots.id, s.seedPackets.lotId)))
        .leftJoin(
          s.seedGenotypes,
          seedWhere(scope, s.seedGenotypes, eq(s.seedGenotypes.id, s.seedLots.genotypeId)),
        )
        .leftJoin(
          s.seedSowingCancellations,
          seedWhere(
            scope,
            s.seedSowingCancellations,
            eq(s.seedSowingCancellations.sowingId, s.seedSowings.id),
          ),
        )
        .where(
          seedWhere(
            scope,
            s.seedSowings,
            inArray(
              s.seedSowings.plotId,
              selected.map((plot) => plot.id),
            ),
          ),
        )
        .orderBy(asc(s.seedSowings.createdAt), asc(s.seedSowings.id))
    : [];
  if (facts.length !== expected)
    throw new SeedError("The trial metadata could not be read consistently. Reload and retry.");
  const byPlot = new Map(facts.map((fact) => [fact.plotId, fact]));
  const rows: SeedMetadataRow[] = eligible.map((plot) => {
    const fact = byPlot.get(plot.id);
    if (!fact)
      throw new SeedError("The trial metadata could not be read consistently. Reload and retry.");
    return {
      plot_id: plot.identifier,
      lot_code: fact.lotCode,
      sowing_state: fact.cancelled ? "cancelled" : "confirmed",
      genotype_code: fact.genotypeCode ?? "",
      genotype: fact.genotype ?? "",
      origin_trial: fact.originTrial ?? "",
      origin_year: fact.originYear?.toString() ?? "",
      origin_site: fact.originSite ?? "",
      origin_plot: fact.originPlot ?? "",
      origin_replicate: fact.originReplicate ?? "",
      sowing_date: fact.sowingDate,
      trial_code: trial.code,
      replicate: plot.replicate,
    };
  });
  return { trial, plots, sowings: facts, metadata: { rows, excluded } };
}
