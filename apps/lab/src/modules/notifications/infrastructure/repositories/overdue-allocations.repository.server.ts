import { and, eq, lt, ne } from "drizzle-orm";

import type { Database } from "../../../../db/client.server.ts";
import * as s from "../../../../db/schema.ts";

// Resolve personal data when delivering, never snapshot borrower details into
// the durable queue. Returns and privacy corrections take effect before sending.
export async function readOverdueAllocations(reader: Pick<Database, "select">, now: Date) {
  const rows = await reader
    .select({
      borrower: s.people.name,
      assetTag: s.assets.assetTag,
      asset: s.assetTypes.name,
      dueAt: s.allocations.expectedEndAt,
    })
    .from(s.allocations)
    .innerJoin(s.people, eq(s.people.id, s.allocations.personId))
    .innerJoin(s.assets, eq(s.assets.id, s.allocations.assetId))
    .innerJoin(s.assetTypes, eq(s.assetTypes.id, s.assets.typeId))
    .where(
      and(
        eq(s.allocations.status, "active"),
        lt(s.allocations.expectedEndAt, now),
        ne(s.assets.status, "lost"),
      ),
    )
    .orderBy(s.allocations.expectedEndAt, s.assets.assetTag);
  return rows.flatMap((row) =>
    row.dueAt
      ? [
          {
            borrower: row.borrower,
            assetTag: row.assetTag,
            asset: row.asset,
            dueAt: row.dueAt.toISOString(),
            daysOverdue: Math.ceil((now.getTime() - row.dueAt.getTime()) / 86400000),
          },
        ]
      : [],
  );
}
export type OverdueAllocation = Awaited<ReturnType<typeof readOverdueAllocations>>[number];
