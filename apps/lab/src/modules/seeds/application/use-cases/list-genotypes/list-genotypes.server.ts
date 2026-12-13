import { asc } from "drizzle-orm";

import type { Database } from "../../../../../db/client.server.ts";
import * as s from "../../../../../db/schema.ts";
import { genotypeFields } from "../../../infrastructure/repositories/registration-projections.server.ts";
import { seedWhere } from "../../../infrastructure/repositories/seed-scope.server.ts";
import type { SeedAuthorization } from "../../services/seed-authorization.server.ts";
import { seedRead } from "../../services/seed-store.server.ts";

export function listGenotypes(db: Database, authorize: SeedAuthorization) {
  return seedRead(authorize, (scope) =>
    db
      .select(genotypeFields)
      .from(s.seedGenotypes)
      .where(seedWhere(scope, s.seedGenotypes))
      .orderBy(asc(s.seedGenotypes.code)),
  );
}
