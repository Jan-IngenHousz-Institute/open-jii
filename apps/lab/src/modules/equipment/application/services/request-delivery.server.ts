import { and, eq, inArray } from "drizzle-orm";

import type { Transaction } from "../../../../common/transaction.server.ts";
import type { Database } from "../../../../db/client.server.ts";
import * as s from "../../../../db/schema.ts";
export async function deliveredRoots(
  db: Database | Transaction,
  request: typeof s.requests.$inferSelect,
) {
  const rows = await db
    .select({ id: s.assets.id })
    .from(s.allocations)
    .innerJoin(s.assets, eq(s.allocations.assetId, s.assets.id))
    .where(
      and(
        eq(s.allocations.requestId, request.id),
        eq(s.assets.typeId, request.typeId),
        inArray(s.allocations.status, ["active", "ended"]),
      ),
    );
  return new Set(rows.map((row) => row.id));
}
export const overlaps = (start: Date, end: Date | null, otherStart: Date, otherEnd: Date | null) =>
  start.getTime() < (otherEnd?.getTime() ?? Number.POSITIVE_INFINITY) &&
  otherStart.getTime() < (end?.getTime() ?? Number.POSITIVE_INFINITY);
export async function assertAllocationWindow(
  tx: Transaction,
  asset: typeof s.assets.$inferSelect,
  start: Date,
  end: Date | null,
  ignoreId?: string,
) {
  const rows = await tx
    .select({ allocation: s.allocations, name: s.people.name })
    .from(s.allocations)
    .innerJoin(s.people, eq(s.allocations.personId, s.people.id))
    .where(
      and(
        eq(s.allocations.assetId, asset.id),
        inArray(s.allocations.status, ["planned", "active"]),
      ),
    );
  const conflict = rows.find(
    ({ allocation }) =>
      allocation.id !== ignoreId &&
      overlaps(start, end, allocation.startsAt, allocation.endedAt ?? allocation.expectedEndAt),
  );
  if (conflict)
    throw new Error(
      `${asset.assetTag} conflicts with ${conflict.allocation.status === "planned" ? "a reservation" : "an allocation"} for ${conflict.name}, ${conflict.allocation.startsAt.toISOString()} to ${conflict.allocation.expectedEndAt?.toISOString() ?? "an indefinite return"}. Open the unit's upcoming reservations.`,
    );
}
