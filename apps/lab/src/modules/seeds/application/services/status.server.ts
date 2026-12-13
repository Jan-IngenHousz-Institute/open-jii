import { and, asc, eq } from "drizzle-orm";

import type { Transaction } from "../../../../common/transaction.server.ts";
import type { Database } from "../../../../db/client.server.ts";
import * as s from "../../../../db/schema.ts";
import type { SeedScope } from "../../core/models/seed-access.ts";
import { seedLifecycleSchema } from "../../core/models/status.ts";
import type { SeedPacketBalance, SeedThresholdDefaults } from "../../core/models/status.ts";
import { storedStockThreshold } from "../../core/rules/status-threshold.ts";
import { deriveSeedLotStock } from "../../core/rules/status.ts";
import { seedWhere } from "../../infrastructure/repositories/seed-scope.server.ts";

export const statusCollectionWhere = (scope: SeedScope) =>
  and(
    eq(s.seedCollections.organizationId, scope.organizationId),
    eq(s.seedCollections.id, scope.collectionId),
  );

/** Caller supplies a freshly authorized scope; accepts its snapshot transaction. */
export async function readSeedStatuses(
  db: Database | Transaction,
  scope: SeedScope,
  lotId?: string,
) {
  const rows = await db
    .select({
      id: s.seedLots.id,
      code: s.seedLots.code,
      lifecycle: s.seedLots.status,
      override: s.seedLots.lowStockThreshold,
      grams: s.seedCollections.defaultLowGrams,
      seeds: s.seedCollections.defaultLowSeeds,
      packetId: s.seedPackets.id,
      stockUnit: s.seedPackets.stockUnit,
      balance: s.seedPackets.balance,
    })
    .from(s.seedLots)
    .innerJoin(
      s.seedCollections,
      and(
        statusCollectionWhere(scope),
        eq(s.seedCollections.id, s.seedLots.collectionId),
        eq(s.seedCollections.organizationId, s.seedLots.organizationId),
      ),
    )
    .leftJoin(
      s.seedPackets,
      seedWhere(scope, s.seedPackets, eq(s.seedPackets.lotId, s.seedLots.id)),
    )
    .where(seedWhere(scope, s.seedLots, lotId ? eq(s.seedLots.id, lotId) : undefined))
    .orderBy(asc(s.seedLots.code), asc(s.seedPackets.code));
  const groups = new Map<
    string,
    {
      id: string;
      code: string;
      lifecycle: "active" | "discarded" | "quarantined";
      override: string | null;
      defaults: SeedThresholdDefaults;
      packets: SeedPacketBalance[];
    }
  >();
  for (const row of rows) {
    let group = groups.get(row.id);
    if (!group) {
      group = {
        id: row.id,
        code: row.code,
        lifecycle: seedLifecycleSchema.parse(row.lifecycle),
        override: row.override,
        defaults: { grams: row.grams, seeds: row.seeds },
        packets: [],
      };
      groups.set(row.id, group);
    }
    if (row.packetId && row.stockUnit)
      group.packets.push({ stockUnit: row.stockUnit, balance: row.balance });
  }
  return [...groups.values()].map((group) => ({
    id: group.id,
    code: group.code,
    lifecycle: group.lifecycle,
    thresholdOverride: storedStockThreshold(group.override, "grams"),
    ...deriveSeedLotStock(group.packets, group.override, group.defaults),
  }));
}
