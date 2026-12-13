import { asc, eq } from "drizzle-orm";

import type { Database } from "../../../../../db/client.server.ts";
import * as s from "../../../../../db/schema.ts";
import { SeedError } from "../../../core/models/seed-error.ts";
import {
  genotypeFields,
  lotFields,
} from "../../../infrastructure/repositories/registration-projections.server.ts";
import { seedWhere } from "../../../infrastructure/repositories/seed-scope.server.ts";
import type { SeedAuthorization } from "../../services/seed-authorization.server.ts";
import { seedRead } from "../../services/seed-store.server.ts";

export function getGenotypeDetails(db: Database, authorize: SeedAuthorization, code: string) {
  return seedRead(authorize, async (scope) => {
    const [genotype] = await db
      .select(genotypeFields)
      .from(s.seedGenotypes)
      .where(seedWhere(scope, s.seedGenotypes, eq(s.seedGenotypes.code, code)));
    if (!genotype) throw new SeedError("Seed record was not found");
    const lots = await db
      .select(lotFields)
      .from(s.seedLots)
      .where(seedWhere(scope, s.seedLots, eq(s.seedLots.genotypeId, genotype.id)))
      .orderBy(asc(s.seedLots.code));
    return { genotype, lots };
  });
}
