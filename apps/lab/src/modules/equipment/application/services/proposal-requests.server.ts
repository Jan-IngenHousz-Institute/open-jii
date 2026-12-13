import { and, eq } from "drizzle-orm";

import type { Actor, Transaction } from "../../../../common/transaction.server.ts";
import * as s from "../../../../db/schema.ts";
import type { ProposalLine, ProposalRecord } from "../../core/models/proposal.ts";
import { proposalLoanWindow } from "../../core/rules/proposal-window.ts";
import { requireOpenBorrower } from "./borrower.server.ts";
import { writeEvent } from "./register-events.server.ts";
import { assertAllocationWindow } from "./request-delivery.server.ts";
export async function createApprovedProposalRequest(
  tx: Transaction,
  actor: Actor,
  proposal: ProposalRecord,
  line: ProposalLine,
  quantity: number,
  tags: string[],
) {
  if (!quantity || line.itemKind === "consumable" || line.countRole === "ambit") {
    if (tags.length)
      throw new Error(
        "Name units only on a tracked request line. Ambits attach to the kit at handover",
      );
    return { requestId: null, reservations: [] as string[] };
  }
  if (!proposal.requesterPersonId || !line.typeId)
    throw new Error("The proposal has no requester or type");
  await requireOpenBorrower(tx, proposal.requesterPersonId);
  const [site] = await tx
    .select()
    .from(s.proposalSites)
    .where(and(eq(s.proposalSites.id, line.siteId), eq(s.proposalSites.proposalId, proposal.id)));
  if (!site?.locationId)
    throw new Error("Link every approved tracked item's site to a register location");
  const { startsAt, endsAt } = proposalLoanWindow(proposal);
  const [request] = await tx
    .insert(s.requests)
    .values({
      proposalId: proposal.id,
      requesterPersonId: proposal.requesterPersonId,
      projectId: proposal.projectId,
      typeId: line.typeId,
      quantity,
      locationId: site.locationId,
      startsAt,
      endsAt,
      status: "approved",
      decidedBy: actor.id,
      decidedAt: new Date(),
      notes: `${proposal.reference} · ${site.name}`,
    })
    .returning();
  await writeEvent(tx, actor.id, "request_created", null, {
    requestId: request.id,
    proposalId: proposal.id,
    typeId: line.typeId,
    quantity,
    startsAt: startsAt.toISOString(),
    endsAt: endsAt.toISOString(),
  });
  await writeEvent(tx, actor.id, "request_approved", null, {
    requestId: request.id,
    proposalId: proposal.id,
    decision: "approved",
  });
  if (tags.length > quantity || new Set(tags).size !== tags.length)
    throw new Error("Named units must be distinct and fit the approved quantity");
  const reservations: string[] = [];
  for (const tag of tags) {
    if (startsAt <= new Date())
      throw new Error("Name units at handover when the collection date has already arrived");
    const [asset] = await tx.select().from(s.assets).where(eq(s.assets.assetTag, tag));
    if (!asset || asset.typeId !== line.typeId || ["retired", "lost"].includes(asset.status))
      throw new Error(`${tag} is not an eligible unit of this type`);
    await assertAllocationWindow(tx, asset, startsAt, endsAt);
    const [reservation] = await tx
      .insert(s.allocations)
      .values({
        assetId: asset.id,
        personId: proposal.requesterPersonId,
        projectId: proposal.projectId,
        locationId: site.locationId,
        startsAt,
        expectedEndAt: endsAt,
        status: "planned",
        createdBy: actor.id,
        requestId: request.id,
      })
      .returning();
    reservations.push(reservation.id);
    await writeEvent(tx, actor.id, "reserved", asset.id, {
      reservationId: reservation.id,
      requestId: request.id,
      proposalId: proposal.id,
      startsAt: startsAt.toISOString(),
      expectedEndAt: endsAt.toISOString(),
      personId: proposal.requesterPersonId,
    });
  }
  return { requestId: request.id, reservations };
}
