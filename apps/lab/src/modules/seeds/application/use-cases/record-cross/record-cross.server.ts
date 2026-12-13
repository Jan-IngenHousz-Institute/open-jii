import type { Database } from "../../../../../db/client.server.ts";
import { recordSeedCrossInput } from "../../../core/models/harvest.ts";
import { harvestOpeningAmount } from "../../../core/rules/harvest-amount.ts";
import { seedHarvestInput } from "../../../core/rules/harvest-input.ts";
import { planHarvestCreation, requireHarvestLot } from "../../services/harvest.server.ts";
import type { SeedAuthorization } from "../../services/seed-authorization.server.ts";
import { runSeedCommand } from "../../services/seed-command.server.ts";
import { seedWrite } from "../../services/seed-store.server.ts";

export function recordCross(db: Database, authorize: SeedAuthorization, raw: unknown) {
  return seedWrite(db, authorize, async (tx, scope) => {
    const { requestId, ...payload } = seedHarvestInput(recordSeedCrossInput, raw);
    payload.amount = harvestOpeningAmount(payload.amount, payload.stockUnit);
    return runSeedCommand(
      tx,
      scope,
      { requestId, kind: "cross_recorded", payload },
      async (command) => {
        for (const parent of [payload.maternalLotId, payload.paternalLotId])
          if (parent !== null) await requireHarvestLot(tx, scope, parent);
        const plan = await planHarvestCreation(tx, scope, {
          ...payload,
          kind: "cross",
          sourceSowingId: null,
          genotypeId: null,
          originTrial: null,
          originYear: null,
          originSite: null,
          originPlot: null,
          originReplicate: null,
          parents: [
            { role: "maternal", lotId: payload.maternalLotId },
            { role: "paternal", lotId: payload.paternalLotId },
          ],
        });
        return { result: plan.result, apply: () => plan.apply(command) };
      },
    );
  });
}
