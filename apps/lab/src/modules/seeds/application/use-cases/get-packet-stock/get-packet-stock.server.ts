import { and, asc, eq } from "drizzle-orm";

import type { Database } from "../../../../../db/client.server.ts";
import * as s from "../../../../../db/schema.ts";
import { SeedError } from "../../../core/models/seed-error.ts";
import {
  formatSeedAmount,
  storedSeedAmount,
  storedStockUnit,
} from "../../../core/rules/seed-amount.ts";
import { seedWhere } from "../../../infrastructure/repositories/seed-scope.server.ts";
import type { SeedAuthorization } from "../../services/seed-authorization.server.ts";
import { seedRead } from "../../services/seed-store.server.ts";

export function getPacketStock(db: Database, authorize: SeedAuthorization, packetId: string) {
  return seedRead(authorize, async (scope) => {
    // One SQL snapshot keeps projection/history coherent across a commit.
    const rows = await db
      .select({ packet: s.seedPackets, movement: s.seedStockMovements })
      .from(s.seedPackets)
      .leftJoin(
        s.seedStockMovements,
        seedWhere(
          scope,
          s.seedStockMovements,
          and(
            eq(s.seedStockMovements.packetId, s.seedPackets.id),
            eq(s.seedStockMovements.organizationId, s.seedPackets.organizationId),
            eq(s.seedStockMovements.collectionId, s.seedPackets.collectionId),
          ),
        ),
      )
      .where(seedWhere(scope, s.seedPackets, eq(s.seedPackets.id, packetId)))
      .orderBy(asc(s.seedStockMovements.sequence));
    const packet = rows[0]?.packet;
    if (!packet) throw new SeedError("Seed record was not found");
    const unit = storedStockUnit(packet.stockUnit);
    const movements = rows.flatMap((row) => (row.movement ? [row.movement] : []));
    return {
      ...packet,
      stockUnit: unit,
      balance:
        packet.balance === null
          ? null
          : formatSeedAmount(storedSeedAmount(packet.balance, unit), unit),
      movements: movements.map((row) => ({
        ...row,
        before:
          row.before === null ? null : formatSeedAmount(storedSeedAmount(row.before, unit), unit),
        after: formatSeedAmount(storedSeedAmount(row.after, unit), unit),
      })),
    };
  });
}
