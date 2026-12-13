import { desc, eq } from "drizzle-orm";

import type { Database } from "../../../../../db/client.server.ts";
import * as s from "../../../../../db/schema.ts";
import { seedWhere } from "../../../infrastructure/repositories/seed-scope.server.ts";
import type { SeedAuthorization } from "../../services/seed-authorization.server.ts";
import { seedRead } from "../../services/seed-store.server.ts";

export function listLotEventRecords(db: Database, authorize: SeedAuthorization, lotId: string) {
  return seedRead(authorize, (scope) =>
    db
      .select()
      .from(s.seedEvents)
      .where(seedWhere(scope, s.seedEvents, eq(s.seedEvents.lotId, lotId)))
      .orderBy(desc(s.seedEvents.sequence)),
  );
}
