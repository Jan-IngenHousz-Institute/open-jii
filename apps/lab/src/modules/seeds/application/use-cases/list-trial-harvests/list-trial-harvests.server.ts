import { and, desc, eq } from "drizzle-orm";

import type { Database } from "../../../../../db/client.server.ts";
import * as s from "../../../../../db/schema.ts";
import { SeedError } from "../../../core/models/seed-error.ts";
import { formatSeedAmount, parseSeedAmount } from "../../../core/rules/seed-amount.ts";
import { seedWhere } from "../../../infrastructure/repositories/seed-scope.server.ts";
import type { SeedAuthorization } from "../../services/seed-authorization.server.ts";
import { seedRead } from "../../services/seed-store.server.ts";

function storedAmount(value: string | null, stockUnit: string) {
  if (value === null) return null;
  if (stockUnit !== "seeds" && stockUnit !== "grams") throw new SeedError("Check the stock unit");
  return formatSeedAmount(parseSeedAmount(value, "grams"), stockUnit);
}

export function listTrialHarvests(db: Database, authorize: SeedAuthorization, trialId: string) {
  return seedRead(authorize, async (scope) => {
    const [trial] = await db
      .select({ id: s.seedTrials.id })
      .from(s.seedTrials)
      .where(seedWhere(scope, s.seedTrials, eq(s.seedTrials.id, trialId)));
    if (!trial) throw new SeedError("Seed record was not found");
    const rows = await db
      .select({
        id: s.seedHarvests.id,
        sourceSowingId: s.seedHarvests.sourceSowingId,
        lotId: s.seedLots.id,
        lotCode: s.seedLots.code,
        packetId: s.seedPackets.id,
        packetCode: s.seedPackets.code,
        occurredOn: s.seedHarvests.occurredOn,
        amount: s.seedHarvests.amount,
        stockUnit: s.seedHarvests.stockUnit,
      })
      .from(s.seedHarvests)
      .innerJoin(
        s.seedSowings,
        seedWhere(scope, s.seedSowings, eq(s.seedSowings.id, s.seedHarvests.sourceSowingId)),
      )
      .innerJoin(
        s.seedPlots,
        seedWhere(
          scope,
          s.seedPlots,
          and(eq(s.seedPlots.id, s.seedSowings.plotId), eq(s.seedPlots.trialId, trialId)),
        ),
      )
      .innerJoin(s.seedLots, seedWhere(scope, s.seedLots, eq(s.seedLots.id, s.seedHarvests.lotId)))
      .innerJoin(
        s.seedPackets,
        seedWhere(scope, s.seedPackets, eq(s.seedPackets.id, s.seedHarvests.packetId)),
      )
      .where(seedWhere(scope, s.seedHarvests))
      .orderBy(desc(s.seedHarvests.createdAt));
    return rows.map((row) => ({
      ...row,
      amount: storedAmount(row.amount, row.stockUnit),
    }));
  });
}
