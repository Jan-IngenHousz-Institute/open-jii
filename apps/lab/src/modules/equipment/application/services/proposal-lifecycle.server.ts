import { and, eq, inArray } from "drizzle-orm";

import type { Transaction } from "../../../../common/transaction.server.ts";
import * as s from "../../../../db/schema.ts";
import { writeEvent } from "./register-events.server.ts";
import { deliveredRoots } from "./request-delivery.server.ts";

export async function closeCompletedProposal(tx: Transaction, actor: string, proposalId: string) {
  const [proposal] = await tx.select().from(s.proposals).where(eq(s.proposals.id, proposalId));
  if (!proposal || proposal.status !== "approved") return;
  const requests = await tx.select().from(s.requests).where(eq(s.requests.proposalId, proposalId));
  const lines = await tx
    .select()
    .from(s.proposalLines)
    .where(eq(s.proposalLines.proposalId, proposalId));
  const units = requests.length
    ? await tx
        .select({ allocation: s.allocations, asset: s.assets })
        .from(s.allocations)
        .innerJoin(s.assets, eq(s.assets.id, s.allocations.assetId))
        .where(
          inArray(
            s.allocations.requestId,
            requests.map((row) => row.id),
          ),
        )
    : [];
  const custody = units.filter((row) => ["active", "ended"].includes(row.allocation.status));
  if (!custody.length && !lines.some((line) => line.handedOverAt) && !proposal.cancelReason) return;
  if (custody.some((row) => row.allocation.status === "active" && row.asset.status !== "lost"))
    return;
  if (!proposal.cancelReason) {
    if (
      lines.some(
        (line) =>
          line.itemKind === "consumable" && (line.approvedQuantity ?? 0) > 0 && !line.handedOverAt,
      )
    )
      return;
    for (const request of requests)
      if (
        request.status !== "cancelled" &&
        (await deliveredRoots(tx, request)).size < request.quantity
      )
        return;
  }
  const returned = [
    ...new Set(
      custody.filter((row) => row.allocation.status === "ended").map((row) => row.asset.assetTag),
    ),
  ];
  const lost = [
    ...new Set(
      custody.filter((row) => row.asset.status === "lost").map((row) => row.asset.assetTag),
    ),
  ];
  const returnedEvents = await tx.select().from(s.events).where(eq(s.events.kind, "returned"));
  const damaged = [
    ...new Set(
      returnedEvents
        .filter(
          (event) =>
            event.payload.proposalId === proposalId && event.payload.condition === "damaged",
        )
        .map((event) => custody.find((row) => row.asset.id === event.assetId)?.asset.assetTag)
        .filter((tag): tag is string => !!tag),
    ),
  ];
  await tx
    .update(s.proposals)
    .set({
      status: "closed",
      closedAt: new Date(),
      updatedAt: new Date(),
      version: proposal.version + 1,
    })
    .where(eq(s.proposals.id, proposalId));
  await writeEvent(tx, actor, "proposal_closed", null, {
    proposalId,
    returned,
    damaged,
    lost,
  });
}
export async function closeProposalsForAssets(tx: Transaction, actor: string, tags: string[]) {
  if (!tags.length) return;
  const rows = await tx
    .select({ proposalId: s.requests.proposalId })
    .from(s.allocations)
    .innerJoin(s.assets, eq(s.assets.id, s.allocations.assetId))
    .innerJoin(s.requests, eq(s.requests.id, s.allocations.requestId))
    .where(
      and(inArray(s.assets.assetTag, tags), inArray(s.allocations.status, ["active", "ended"])),
    );
  for (const id of new Set(rows.map((row) => row.proposalId)))
    if (id) await closeCompletedProposal(tx, actor, id);
}
