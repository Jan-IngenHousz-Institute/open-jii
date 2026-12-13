import { asc } from "drizzle-orm";

import type { Database } from "../../../../../db/client.server.ts";
import * as s from "../../../../../db/schema.ts";
import {
  genotypeFields,
  lotFields,
} from "../../../infrastructure/repositories/registration-projections.server.ts";
import { seedWhere } from "../../../infrastructure/repositories/seed-scope.server.ts";
import type { SeedAuthorization } from "../../services/seed-authorization.server.ts";
import { seedRead } from "../../services/seed-store.server.ts";

export function getRegistrationOverview(db: Database, authorize: SeedAuthorization) {
  return seedRead(authorize, async (scope) => {
    const [genotypes, lots] = await Promise.all([
      db
        .select(genotypeFields)
        .from(s.seedGenotypes)
        .where(seedWhere(scope, s.seedGenotypes))
        .orderBy(asc(s.seedGenotypes.code)),
      db
        .select(lotFields)
        .from(s.seedLots)
        .where(seedWhere(scope, s.seedLots))
        .orderBy(asc(s.seedLots.code)),
    ]);
    return { genotypes, lots };
  });
}
