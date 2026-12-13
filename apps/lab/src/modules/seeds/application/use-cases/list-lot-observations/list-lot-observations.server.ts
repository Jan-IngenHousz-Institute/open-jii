import { eq } from "drizzle-orm";
import { z } from "zod";

import type { Database } from "../../../../../db/client.server.ts";
import * as s from "../../../../../db/schema.ts";
import { SeedError } from "../../../core/models/seed-error.ts";
import { seedWhere } from "../../../infrastructure/repositories/seed-scope.server.ts";
import { readObservationRows } from "../../services/observation-read.server.ts";
import type { SeedAuthorization } from "../../services/seed-authorization.server.ts";
import { seedRead } from "../../services/seed-store.server.ts";

export function listLotObservations(db: Database, authorize: SeedAuthorization, lotId: string) {
  return seedRead(authorize, async (scope) => {
    const [lot] = await db
      .select({ id: s.seedLots.id })
      .from(s.seedLots)
      .where(seedWhere(scope, s.seedLots, eq(s.seedLots.id, z.uuid().parse(lotId))));
    if (!lot) throw new SeedError("Seed record was not found");
    return readObservationRows(db, scope, eq(s.seedObservations.lotId, lot.id));
  });
}
