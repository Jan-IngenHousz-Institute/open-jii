import { eq } from "drizzle-orm";

import type { Database } from "../../../../../db/client.server.ts";
import * as s from "../../../../../db/schema.ts";
import { seedLabelCode } from "../../../core/models/label.ts";
import { SeedError } from "../../../core/models/seed-error.ts";
import { seedWhere } from "../../../infrastructure/repositories/seed-scope.server.ts";
import type { SeedAuthorization } from "../../services/seed-authorization.server.ts";
import { seedRead } from "../../services/seed-store.server.ts";

export function resolvePacketLabel(db: Database, authorize: SeedAuthorization, input: string) {
  const code = seedLabelCode.parse(input);
  return seedRead(authorize, async (scope) => {
    // Resolve by code AND current scope, never globally followed by an
    // ownership check. Anonymous callers cannot probe this lookup.
    const [packet] = await db
      .select({ lotCode: s.seedLots.code, packetId: s.seedPackets.id })
      .from(s.seedPackets)
      .innerJoin(s.seedLots, seedWhere(scope, s.seedLots, eq(s.seedLots.id, s.seedPackets.lotId)))
      .where(seedWhere(scope, s.seedPackets, eq(s.seedPackets.labelCode, code)))
      .limit(1);
    if (!packet) throw new SeedError("Seed record was not found");
    return packet;
  });
}
