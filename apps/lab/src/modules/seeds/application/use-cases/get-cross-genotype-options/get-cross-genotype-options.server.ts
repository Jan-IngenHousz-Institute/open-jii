import { asc } from "drizzle-orm";

import type { Database } from "../../../../../db/client.server.ts";
import * as s from "../../../../../db/schema.ts";
import { seedCrossGenotypeLotInput } from "../../../core/models/genotype-assignment.ts";
import { seedWhere } from "../../../infrastructure/repositories/seed-scope.server.ts";
import { crossGenotypeEligibility } from "../../services/genotype-assignment.server.ts";
import type { SeedAuthorization } from "../../services/seed-authorization.server.ts";
import { seedRead } from "../../services/seed-store.server.ts";

export function getCrossGenotypeOptions(db: Database, authorize: SeedAuthorization, lotId: string) {
  return seedRead(authorize, async (scope) => {
    const data = seedCrossGenotypeLotInput.parse({ lotId });
    const eligible = await crossGenotypeEligibility(db, scope, data.lotId);
    return {
      canAssignGenotype: eligible !== null,
      genotypes: eligible
        ? await db
            .select({
              id: s.seedGenotypes.id,
              code: s.seedGenotypes.code,
              name: s.seedGenotypes.name,
            })
            .from(s.seedGenotypes)
            .where(seedWhere(scope, s.seedGenotypes))
            .orderBy(asc(s.seedGenotypes.code))
        : [],
    };
  });
}
