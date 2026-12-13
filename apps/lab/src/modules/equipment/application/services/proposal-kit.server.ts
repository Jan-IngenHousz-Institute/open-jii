import { and, eq, inArray } from "drizzle-orm";

import type { Transaction } from "../../../../common/transaction.server.ts";
import * as s from "../../../../db/schema.ts";
import { deliveredRoots } from "./request-delivery.server.ts";

type Asset = typeof s.assets.$inferSelect;
type Request = typeof s.requests.$inferSelect;
export async function kitRequestAssignments(
  tx: Transaction,
  request: Request,
  units: Asset[],
  roots: Set<string>,
  now: Date,
) {
  const assignments = new Map(units.map((unit) => [unit.id, request]));
  if (!request.proposalId) return assignments;
  const lines = await tx
    .select()
    .from(s.proposalLines)
    .where(eq(s.proposalLines.proposalId, request.proposalId));
  const rootLine = lines.find((line) => line.requestId === request.id);
  if (!rootLine) throw new Error("The proposal request has no approved line");
  const requests = await tx
    .select()
    .from(s.requests)
    .where(eq(s.requests.proposalId, request.proposalId));

  const planned = units.length
    ? await tx
        .select()
        .from(s.allocations)
        .where(
          and(
            inArray(
              s.allocations.assetId,
              units.map((unit) => unit.id),
            ),
            eq(s.allocations.status, "planned"),
          ),
        )
    : [];
  const used = new Map<string, number>();
  const delivered = new Map<string, Set<string>>();
  for (const candidate of requests)
    delivered.set(candidate.id, await deliveredRoots(tx, candidate));
  const candidates = units
    .filter((unit) => !roots.has(unit.id))
    .map((unit) => {
      const matches = lines.filter(
        (line) =>
          line.siteId === rootLine.siteId &&
          line.typeId === unit.typeId &&
          (line.approvedQuantity ?? 0) > 0,
      );
      if (matches.some((line) => line.countRole === "ambit")) return null;
      const eligible = requests.filter(
        (candidate) =>
          matches.some((line) => line.requestId === candidate.id) &&
          candidate.status === "approved" &&
          candidate.endsAt > now &&
          candidate.typeId === unit.typeId &&
          candidate.requesterPersonId === request.requesterPersonId &&
          candidate.locationId === request.locationId,
      );

      const reservation = planned.find(
        (row) =>
          row.assetId === unit.id && eligible.some((candidate) => candidate.id === row.requestId),
      );
      return { unit, eligible, reservation };
    })
    .filter((candidate) => candidate !== null);
  // Claim every named reservation before unnamed children consume its request.
  const named = candidates.filter((candidate) => candidate.reservation);
  const unnamed = candidates.filter((candidate) => !candidate.reservation);
  for (const { unit, eligible, reservation } of [...named, ...unnamed]) {
    const own = eligible.find(
      (candidate) =>
        (!reservation || reservation.requestId === candidate.id) &&
        !delivered.get(candidate.id)?.has(unit.id) &&
        candidate.quantity -
          (delivered.get(candidate.id)?.size ?? 0) -
          (used.get(candidate.id) ?? 0) >
          0,
    );
    if (!own)
      throw new Error(
        `${unit.assetTag} has no matching open accessory request with remaining quantity for this proposal and site. Included units exceed the remaining quantity, or the request is closed. Ask an administrator to add a proposal line, or check it out separately.`,
      );
    assignments.set(unit.id, own);
    used.set(own.id, (used.get(own.id) ?? 0) + 1);
  }
  const distinct = new Map([...assignments.values()].map((row) => [row.id, row]));
  for (const row of distinct.values()) {
    const delivered = await deliveredRoots(tx, row);
    const selected = units.filter(
      (unit) => assignments.get(unit.id)?.id === row.id && unit.typeId === row.typeId,
    );
    if (
      selected.some((unit) => delivered.has(unit.id)) ||
      selected.length > row.quantity - delivered.size
    )
      throw new Error(
        `Included units exceed the remaining quantity for request ${row.id}. Exclude an accessory or ask the team to adjust its proposal line.`,
      );
  }
  return assignments;
}
