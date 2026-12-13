import { asc } from "drizzle-orm";

import type { Database } from "../../../../../db/client.server.ts";
import * as s from "../../../../../db/schema.ts";
import { seedWhere } from "../../../infrastructure/repositories/seed-scope.server.ts";
import type { SeedAuthorization } from "../../services/seed-authorization.server.ts";
import { seedRead } from "../../services/seed-store.server.ts";

export function listParentLots(db: Database, authorize: SeedAuthorization) {
  return seedRead(authorize, (scope) =>
    db
      .select({ id: s.seedLots.id, code: s.seedLots.code })
      .from(s.seedLots)
      .where(seedWhere(scope, s.seedLots))
      .orderBy(asc(s.seedLots.code)),
  );
}
