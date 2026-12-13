import { and, eq } from "drizzle-orm";

import type { Actor, Transaction } from "../../../../../common/transaction.server.ts";
import * as s from "../../../../../db/schema.ts";
import type { ProposalRecord, ReviewProposalData } from "../../../core/models/proposal.ts";
import { touchProposal } from "../../services/proposal-revision.server.ts";
import { writeEvent } from "../../services/register-events.server.ts";
import { assertAllocationWindow } from "../../services/request-delivery.server.ts";
export async function extendProposalCustody(
  tx: Transaction,
  actor: Actor,
  proposal: ProposalRecord,
  data: Extract<ReviewProposalData, { action: "extend" }>,
) {
  if (proposal.status !== "approved") throw new Error("Only approved proposals can be extended");
  const end = new Date(`${data.returnBy}T23:59:00Z`);
  if (end <= new Date()) throw new Error("Choose a future return date");
  const active = await tx
    .select({ allocation: s.allocations, asset: s.assets })
    .from(s.allocations)
    .innerJoin(s.assets, eq(s.assets.id, s.allocations.assetId))
    .innerJoin(s.requests, eq(s.requests.id, s.allocations.requestId))
    .where(and(eq(s.requests.proposalId, proposal.id), eq(s.allocations.status, "active")));
  const extend = active.filter((row) => row.asset.status !== "lost");
  if (!extend.length) throw new Error("There are no checked-out units to extend");
  for (const { allocation, asset } of extend) {
    if (!allocation.expectedEndAt || end <= allocation.expectedEndAt)
      throw new Error("The new return date must extend every checked-out unit's current window");
    await assertAllocationWindow(tx, asset, allocation.startsAt, end, allocation.id);
  }
  for (const { allocation, asset } of extend) {
    await tx
      .update(s.allocations)
      .set({ expectedEndAt: end })
      .where(eq(s.allocations.id, allocation.id));
    await writeEvent(tx, actor.id, "allocation_extended", asset.id, {
      proposalId: proposal.id,
      allocationId: allocation.id,
      before: allocation.expectedEndAt?.toISOString() ?? null,
      after: end.toISOString(),
      reason: data.reason,
    });
  }
  await touchProposal(tx, proposal);
}
