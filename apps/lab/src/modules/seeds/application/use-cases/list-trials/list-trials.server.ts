import { desc } from "drizzle-orm";

import type { Database } from "../../../../../db/client.server.ts";
import * as s from "../../../../../db/schema.ts";
import { seedWhere } from "../../../infrastructure/repositories/seed-scope.server.ts";
import { trialFields } from "../../../infrastructure/repositories/trial-projections.server.ts";
import type { SeedAuthorization } from "../../services/seed-authorization.server.ts";
import { seedRead } from "../../services/seed-store.server.ts";

export function listTrials(db: Database, authorize: SeedAuthorization) {
  return seedRead(authorize, (scope) =>
    db
      .select(trialFields)
      .from(s.seedTrials)
      .where(seedWhere(scope, s.seedTrials))
      .orderBy(desc(s.seedTrials.createdAt)),
  );
}
