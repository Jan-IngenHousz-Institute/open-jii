import { asc, eq } from "drizzle-orm";

import type { Database } from "../../../../../db/client.server.ts";
import * as s from "../../../../../db/schema.ts";
import { SeedError } from "../../../core/models/seed-error.ts";
import {
  genotypeFields,
  lotFields,
  packetFields,
} from "../../../infrastructure/repositories/registration-projections.server.ts";
import { seedWhere } from "../../../infrastructure/repositories/seed-scope.server.ts";
import { crossGenotypeEligibility } from "../../services/genotype-assignment.server.ts";
import type { SeedAuthorization } from "../../services/seed-authorization.server.ts";
import { seedRead } from "../../services/seed-store.server.ts";

export function getLotDetails(db: Database, authorize: SeedAuthorization, code: string) {
  return seedRead(authorize, async (scope) => {
    const [lot] = await db
      .select(lotFields)
      .from(s.seedLots)
      .where(seedWhere(scope, s.seedLots, eq(s.seedLots.code, code)));
    if (!lot) throw new SeedError("Seed record was not found");
    const packets = await db
      .select(packetFields)
      .from(s.seedPackets)
      .where(seedWhere(scope, s.seedPackets, eq(s.seedPackets.lotId, lot.id)))
      .orderBy(asc(s.seedPackets.code));
    const [genotype] = lot.genotypeId
      ? await db
          .select(genotypeFields)
          .from(s.seedGenotypes)
          .where(seedWhere(scope, s.seedGenotypes, eq(s.seedGenotypes.id, lot.genotypeId)))
      : [];
    return {
      lot,
      packets,
      genotype: genotype ?? null,
      canAssignGenotype:
        lot.genotypeId === null && (await crossGenotypeEligibility(db, scope, lot.id)) !== null,
    };
  });
}
