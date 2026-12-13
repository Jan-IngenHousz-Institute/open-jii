import { asc, eq, inArray, sql } from "drizzle-orm";

import type { Transaction } from "../../../../common/transaction.server.ts";
import * as s from "../../../../db/schema.ts";
import type { SeedScope } from "../../core/models/seed-access.ts";
import { SeedError } from "../../core/models/seed-error.ts";
import { formatSeedAmount, parseSeedAmount } from "../../core/rules/seed-amount.ts";
import { seedTrialCsvLimits } from "../../infrastructure/adapters/trial-csv.server.ts";
import type { SeedTrialCsvRow } from "../../infrastructure/adapters/trial-csv.server.ts";
import { seedWhere } from "../../infrastructure/repositories/seed-scope.server.ts";
import { readSeedSowingObservationsInTransaction } from "./sowing-observations.server.ts";
import { readSeedTrialSnapshot } from "./trial-snapshot.server.ts";

function storedAmount(value: string, unit: string) {
  if (unit !== "grams" && unit !== "seeds") throw new SeedError("Check the stock unit");
  return formatSeedAmount(parseSeedAmount(value, "grams"), unit);
}

export async function projectSeedTrialCsv(tx: Transaction, scope: SeedScope, trialId: string) {
  const snapshot = await readSeedTrialSnapshot(tx, scope, trialId, true);
  const plots = new Map(snapshot.plots.map((plot) => [plot.id, plot]));
  const rows: SeedTrialCsvRow[] = [];
  const common = new Map<string, Omit<SeedTrialCsvRow, "record_kind">>();
  for (const fact of snapshot.sowings) {
    const plot = plots.get(fact.plotId);
    if (!plot) throw new SeedError("Seed record was not found");
    const fields = {
      trial_code: snapshot.trial.code,
      plot_id: plot.identifier,
      replicate: plot.replicate,
      sowing_id: fact.sowingId,
      sowing_state: fact.cancelled ? "cancelled" : "confirmed",
      sown_on: fact.sowingDate,
      sown_lot_code: fact.lotCode,
      sown_packet_code: fact.packetCode,
      sown_amount: storedAmount(fact.amount, fact.stockUnit),
      sown_unit: fact.stockUnit,
    };
    common.set(fact.sowingId, fields);
    rows.push({ record_kind: "sowing", ...fields });
  }
  function fieldsFor(sowingId: string) {
    const fields = common.get(sowingId);
    if (!fields) throw new SeedError("Seed record was not found");
    return fields;
  }
  const ids = snapshot.sowings.map((row) => row.sowingId);
  if (!ids.length) return rows;
  const harvests = await tx
    .select({
      id: s.seedHarvests.id,
      sowingId: s.seedHarvests.sourceSowingId,
      date: s.seedHarvests.occurredOn,
      amount: s.seedHarvests.amount,
      unit: s.seedHarvests.stockUnit,
      lotCode: s.seedLots.code,
      packetCode: s.seedPackets.code,
    })
    .from(s.seedHarvests)
    .innerJoin(s.seedLots, seedWhere(scope, s.seedLots, eq(s.seedLots.id, s.seedHarvests.lotId)))
    .innerJoin(
      s.seedPackets,
      seedWhere(scope, s.seedPackets, eq(s.seedPackets.id, s.seedHarvests.packetId)),
    )
    .where(seedWhere(scope, s.seedHarvests, inArray(s.seedHarvests.sourceSowingId, ids)))
    .orderBy(asc(s.seedHarvests.createdAt), asc(s.seedHarvests.id))
    .limit(seedTrialCsvLimits.rows - rows.length + 1);
  for (const fact of harvests) {
    rows.push({
      ...fieldsFor(fact.sowingId ?? ""),
      record_kind: "harvest",
      harvest_id: fact.id,
      harvest_date: fact.date,
      harvest_lot_code: fact.lotCode,
      harvest_packet_code: fact.packetCode,
      harvest_amount: fact.amount === null ? "" : storedAmount(fact.amount, fact.unit),
      harvest_unit: fact.unit,
    });
  }
  const [count] = await tx
    .select({ value: sql<number>`count(*)::int` })
    .from(s.seedObservations)
    .where(seedWhere(scope, s.seedObservations, inArray(s.seedObservations.sowingId, ids)));
  if (rows.length + (count?.value ?? 0) > seedTrialCsvLimits.rows)
    throw new SeedError("Trial CSV exceeds 20,000 rows. Export a smaller trial.");
  for (let offset = 0; offset < ids.length; offset += 200) {
    const targets = await readSeedSowingObservationsInTransaction(
      tx,
      scope,
      ids.slice(offset, offset + 200),
    );
    for (const { target, observations } of targets) {
      const corrected = new Set(
        observations.flatMap((row) => (row.correctsId ? [row.correctsId] : [])),
      );
      for (const observation of observations)
        rows.push({
          ...fieldsFor(target.sowingId),
          record_kind: "observation",
          // The reader and all other facts share the caller's lock/snapshot.
          sowing_state: target.cancelled ? "cancelled" : "confirmed",
          observation_id: observation.id,
          observation_type: observation.definition.name,
          observation_version: String(observation.definition.version),
          observed_on: observation.observedDate,
          observation_value:
            typeof observation.value === "string"
              ? observation.value
              : JSON.stringify(observation.value),
          observation_numeric_value: observation.numericValue ?? "",
          observation_method: observation.method,
          observation_state: corrected.has(observation.id) ? "corrected" : "current",
          corrects_observation_id: observation.correctsId ?? "",
          observation_reason: observation.reason ?? "",
        });
    }
  }
  return rows;
}
