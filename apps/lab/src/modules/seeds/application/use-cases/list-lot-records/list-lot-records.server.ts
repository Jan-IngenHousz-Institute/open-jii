import { asc, eq } from "drizzle-orm";

import type { Database } from "../../../../../db/client.server.ts";
import * as s from "../../../../../db/schema.ts";
import { seedWhere } from "../../../infrastructure/repositories/seed-scope.server.ts";
import type { SeedAuthorization } from "../../services/seed-authorization.server.ts";
import { seedRead } from "../../services/seed-store.server.ts";

export function listLotRecords(db: Database, authorize: SeedAuthorization, genotypeId?: string) {
  return seedRead(authorize, (scope) =>
    db
      .select()
      .from(s.seedLots)
      .where(
        seedWhere(
          scope,
          s.seedLots,
          genotypeId ? eq(s.seedLots.genotypeId, genotypeId) : undefined,
        ),
      )
      .orderBy(asc(s.seedLots.code)),
  );
}
