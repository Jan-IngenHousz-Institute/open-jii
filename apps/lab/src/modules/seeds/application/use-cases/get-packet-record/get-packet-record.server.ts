import { eq } from "drizzle-orm";

import type { Database } from "../../../../../db/client.server.ts";
import * as s from "../../../../../db/schema.ts";
import { SeedError } from "../../../core/models/seed-error.ts";
import { seedWhere } from "../../../infrastructure/repositories/seed-scope.server.ts";
import type { SeedAuthorization } from "../../services/seed-authorization.server.ts";
import { seedRead } from "../../services/seed-store.server.ts";

export function getPacketRecord(db: Database, authorize: SeedAuthorization, labelCode: string) {
  return seedRead(authorize, async (scope) => {
    const [row] = await db
      .select()
      .from(s.seedPackets)
      .where(seedWhere(scope, s.seedPackets, eq(s.seedPackets.labelCode, labelCode)));
    if (!row) throw new SeedError("Seed record was not found");
    return row;
  });
}
