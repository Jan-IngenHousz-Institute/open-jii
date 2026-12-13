import { eq } from "drizzle-orm";

import type { Database } from "../../../../../db/client.server.ts";
import * as s from "../../../../../db/schema.ts";
import { SeedError } from "../../../core/models/seed-error.ts";
import { seedWhere } from "../../../infrastructure/repositories/seed-scope.server.ts";
import type { SeedAuthorization } from "../../services/seed-authorization.server.ts";
import { seedRead } from "../../services/seed-store.server.ts";

export function getLotRecord(db: Database, authorize: SeedAuthorization, code: string) {
  return seedRead(authorize, async (scope) => {
    const [row] = await db
      .select()
      .from(s.seedLots)
      .where(seedWhere(scope, s.seedLots, eq(s.seedLots.code, code)));
    if (!row) throw new SeedError("Seed record was not found");
    const packets = await db
      .select()
      .from(s.seedPackets)
      .where(seedWhere(scope, s.seedPackets, eq(s.seedPackets.lotId, row.id)));
    return { ...row, packets };
  });
}
