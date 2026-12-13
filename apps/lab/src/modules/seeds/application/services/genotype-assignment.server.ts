import { eq } from "drizzle-orm";

import type { Transaction } from "../../../../common/transaction.server.ts";
import type { Database } from "../../../../db/client.server.ts";
import * as s from "../../../../db/schema.ts";
import type { SeedScope } from "../../core/models/seed-access.ts";
import { SeedError } from "../../core/models/seed-error.ts";
import { seedWhere } from "../../infrastructure/repositories/seed-scope.server.ts";

export async function crossGenotypeEligibility(
  db: Database | Transaction,
  scope: SeedScope,
  lotId: string,
) {
  const [lot] = await db
    .select({
      lotId: s.seedLots.id,
      genotypeId: s.seedLots.genotypeId,
      crossId: s.seedHarvests.id,
      kind: s.seedHarvests.kind,
    })
    .from(s.seedLots)
    .leftJoin(
      s.seedHarvests,
      seedWhere(scope, s.seedHarvests, eq(s.seedHarvests.lotId, s.seedLots.id)),
    )
    .where(seedWhere(scope, s.seedLots, eq(s.seedLots.id, lotId)));
  if (!lot) throw new SeedError("Seed record was not found");
  return lot.genotypeId === null && lot.crossId && lot.kind === "cross"
    ? { lotId: lot.lotId, crossId: lot.crossId }
    : null;
}
