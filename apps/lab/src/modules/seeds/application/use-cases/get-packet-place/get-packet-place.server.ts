import { eq } from "drizzle-orm";
import { z } from "zod";

import type { Database } from "../../../../../db/client.server.ts";
import * as s from "../../../../../db/schema.ts";
import { SeedError } from "../../../core/models/seed-error.ts";
import { seedWhere } from "../../../infrastructure/repositories/seed-scope.server.ts";
import type { SeedAuthorization } from "../../services/seed-authorization.server.ts";
import { seedRead } from "../../services/seed-store.server.ts";
import { storagePlaces } from "../../services/storage-places.server.ts";

export function getPacketPlace(db: Database, authorize: SeedAuthorization, packetId: string) {
  return seedRead(authorize, (scope) =>
    db.transaction(
      async (tx) => {
        const id = z.uuid().parse(packetId).toLowerCase();
        const [packet] = await tx
          .select({
            id: s.seedPackets.id,
            code: s.seedPackets.code,
            placeId: s.seedPackets.placeId,
          })
          .from(s.seedPackets)
          .where(seedWhere(scope, s.seedPackets, eq(s.seedPackets.id, id)));
        if (!packet) throw new SeedError("Seed record was not found");
        const places = await storagePlaces(tx, scope);
        return {
          ...packet,
          places,
        };
      },
      { isolationLevel: "repeatable read", accessMode: "read only" },
    ),
  );
}
