import { asc, eq } from "drizzle-orm";

import type { Database } from "../../../../../db/client.server.ts";
import * as s from "../../../../../db/schema.ts";
import { seedWhere } from "../../../infrastructure/repositories/seed-scope.server.ts";
import type { SeedAuthorization } from "../../services/seed-authorization.server.ts";
import { seedRead } from "../../services/seed-store.server.ts";

export function listSowingPackets(db: Database, authorize: SeedAuthorization) {
  return seedRead(authorize, (scope) =>
    db
      .select({
        id: s.seedPackets.id,
        code: s.seedPackets.code,
        lotId: s.seedPackets.lotId,
        lotCode: s.seedLots.code,
        stockUnit: s.seedPackets.stockUnit,
        balance: s.seedPackets.balance,
      })
      .from(s.seedPackets)
      .innerJoin(s.seedLots, seedWhere(scope, s.seedLots, eq(s.seedLots.id, s.seedPackets.lotId)))
      .where(seedWhere(scope, s.seedPackets))
      .orderBy(asc(s.seedPackets.code)),
  );
}
