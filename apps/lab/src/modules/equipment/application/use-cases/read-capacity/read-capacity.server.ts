import { eq } from "drizzle-orm";

import type { Transaction } from "../../../../../common/transaction.server.ts";
import type { Database } from "../../../../../db/client.server.ts";
import * as s from "../../../../../db/schema.ts";
import { deliveredRoots, overlaps } from "../../services/request-delivery.server.ts";
export async function availableCapacity(
  db: Database | Transaction,
  input: {
    typeId: string;
    startsAt: string;
    endsAt: string;
    excludeRequestId?: string | null;
  },
) {
  const start = new Date(input.startsAt);
  const end = new Date(input.endsAt);
  if (end <= start) throw new Error("Capacity window end must follow its start");
  const [units, allocations, requests] = await Promise.all([
    db.select().from(s.assets).where(eq(s.assets.typeId, input.typeId)),
    db.select().from(s.allocations),
    db.select().from(s.requests).where(eq(s.requests.typeId, input.typeId)),
  ]);
  const eligible = new Set(
    units
      .filter((unit) => unit.status !== "retired" && unit.status !== "lost")
      .map((unit) => unit.id),
  );
  const occupied = new Set(
    allocations
      .filter(
        (row) =>
          eligible.has(row.assetId) &&
          ["planned", "active"].includes(row.status) &&
          overlaps(start, end, row.startsAt, row.endedAt ?? row.expectedEndAt),
      )
      .map((row) => row.assetId),
  );
  let committed = 0;
  for (const request of requests)
    if (
      request.status === "approved" &&
      request.id !== input.excludeRequestId &&
      overlaps(start, end, request.startsAt, request.endsAt)
    )
      committed += Math.max(request.quantity - (await deliveredRoots(db, request)).size, 0);
  return {
    total: eligible.size,
    occupied: occupied.size,
    committed,
    available: eligible.size - occupied.size - committed,
  };
}
