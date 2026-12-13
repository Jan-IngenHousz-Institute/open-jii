import { eq } from "drizzle-orm";

import type { Transaction } from "../../../../../common/transaction.server.ts";
import type { Database } from "../../../../../db/client.server.ts";
import * as s from "../../../../../db/schema.ts";
import { recordSeedHarvestInput } from "../../../core/models/harvest.ts";
import type { SeedScope } from "../../../core/models/seed-access.ts";
import { SeedError } from "../../../core/models/seed-error.ts";
import { harvestOpeningAmount } from "../../../core/rules/harvest-amount.ts";
import { seedHarvestInput } from "../../../core/rules/harvest-input.ts";
import { seedWhere } from "../../../infrastructure/repositories/seed-scope.server.ts";
import { planHarvestCreation } from "../../services/harvest.server.ts";
import type { SeedAuthorization } from "../../services/seed-authorization.server.ts";
import { runSeedCommand } from "../../services/seed-command.server.ts";
import { seedWrite } from "../../services/seed-store.server.ts";

async function source(tx: Transaction, scope: SeedScope, sowingId: string) {
  const [row] = await tx
    .select({
      sowingId: s.seedSowings.id,
      lotId: s.seedPackets.lotId,
      genotypeId: s.seedLots.genotypeId,
      plot: s.seedPlots.identifier,
      replicate: s.seedPlots.replicate,
      trialCode: s.seedTrials.code,
      site: s.seedTrials.site,
    })
    .from(s.seedSowings)
    .innerJoin(
      s.seedPackets,
      seedWhere(scope, s.seedPackets, eq(s.seedPackets.id, s.seedSowings.packetId)),
    )
    .innerJoin(s.seedLots, seedWhere(scope, s.seedLots, eq(s.seedLots.id, s.seedPackets.lotId)))
    .innerJoin(s.seedPlots, seedWhere(scope, s.seedPlots, eq(s.seedPlots.id, s.seedSowings.plotId)))
    .innerJoin(
      s.seedTrials,
      seedWhere(scope, s.seedTrials, eq(s.seedTrials.id, s.seedPlots.trialId)),
    )
    .where(seedWhere(scope, s.seedSowings, eq(s.seedSowings.id, sowingId)));
  if (!row) throw new SeedError("Seed record was not found");
  const [cancelled] = await tx
    .select({ id: s.seedSowingCancellations.id })
    .from(s.seedSowingCancellations)
    .where(
      seedWhere(scope, s.seedSowingCancellations, eq(s.seedSowingCancellations.sowingId, sowingId)),
    );
  if (cancelled)
    throw new SeedError(
      "Cancelled sowings cannot be harvested. Use the new sowing after resowing.",
    );
  return row;
}

export function recordHarvest(db: Database, authorize: SeedAuthorization, raw: unknown) {
  return seedWrite(db, authorize, async (tx, scope) => {
    const { requestId, ...payload } = seedHarvestInput(recordSeedHarvestInput, raw);
    payload.amount = harvestOpeningAmount(payload.amount, payload.stockUnit);
    return runSeedCommand(
      tx,
      scope,
      { requestId, kind: "harvest_recorded", payload },
      async (command) => {
        const origin = await source(tx, scope, payload.sourceSowingId);
        const plan = await planHarvestCreation(tx, scope, {
          ...payload,
          kind: "harvest",
          genotypeId: origin.genotypeId,
          originTrial: origin.trialCode,
          originYear: Number(payload.occurredOn.slice(0, 4)),
          originSite: origin.site,
          originPlot: origin.plot,
          originReplicate: origin.replicate,
          parents: [{ role: "sown", lotId: origin.lotId }],
        });
        return { result: plan.result, apply: () => plan.apply(command) };
      },
    );
  });
}
