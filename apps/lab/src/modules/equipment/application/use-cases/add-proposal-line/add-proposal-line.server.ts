import { and, eq } from "drizzle-orm";

import type { Actor, Transaction } from "../../../../../common/transaction.server.ts";
import * as s from "../../../../../db/schema.ts";
import type { ProposalRecord, ReviewProposalData } from "../../../core/models/proposal.ts";
import { proposalCapacityWarnings } from "../../services/proposal-capacity.server.ts";
import { createApprovedProposalRequest } from "../../services/proposal-requests.server.ts";
import { touchProposal } from "../../services/proposal-revision.server.ts";
import { writeEvent } from "../../services/register-events.server.ts";
export async function addProposalLine(
  tx: Transaction,
  actor: Actor,
  proposal: ProposalRecord,
  data: Extract<ReviewProposalData, { action: "addLine" }>,
) {
  if (!["submitted", "approved"].includes(proposal.status) || proposal.cancelReason)
    throw new Error("Add lines only to a submitted or approved proposal awaiting delivery");
  const [site] = await tx
    .select()
    .from(s.proposalSites)
    .where(and(eq(s.proposalSites.id, data.siteId), eq(s.proposalSites.proposalId, proposal.id)));
  if (!site) throw new Error("Choose an existing proposal site");
  const [type] =
    data.itemKind === "asset_type"
      ? await tx.select().from(s.assetTypes).where(eq(s.assetTypes.key, data.itemKey))
      : [];
  const [consumable] =
    data.itemKind === "consumable"
      ? await tx
          .select()
          .from(s.consumables)
          .where(and(eq(s.consumables.key, data.itemKey), eq(s.consumables.active, true)))
      : [];
  if (!type && !consumable) throw new Error("Choose an item from the catalogue");
  const rules = type
    ? await tx
        .select()
        .from(s.kitRules)
        .where(and(eq(s.kitRules.assetTypeKey, type.key), eq(s.kitRules.active, true)))
    : [];
  const countRole =
    type?.key === "ambit" || rules.some((r) => r.countRole === "ambit") ? "ambit" : "none";
  const warnings = await proposalCapacityWarnings(tx, proposal, [
    {
      typeId: type?.id ?? null,
      quantity: data.quantity,
      itemKind: data.itemKind,
      countRole,
    },
  ]);
  if (warnings.length && !data.capacityAcknowledged)
    throw new Error("Capacity is short. Acknowledge the warning to add this line");
  const [line] = await tx
    .insert(s.proposalLines)
    .values({
      proposalId: proposal.id,
      siteId: site.id,
      itemKind: data.itemKind,
      typeId: type?.id ?? null,
      consumableKey: consumable?.key ?? null,
      itemName: type?.name ?? consumable?.name ?? "Item",
      countRole,
      adminAdded: true,
      suggestedQuantity: 0,
      requestedQuantity: data.quantity,
      teamNote: data.note,
    })
    .returning();
  let requestId: string | null = null;
  if (proposal.status === "approved") {
    ({ requestId } = await createApprovedProposalRequest(
      tx,
      actor,
      proposal,
      line,
      data.quantity,
      [],
    ));
    await tx
      .update(s.proposalLines)
      .set({ approvedQuantity: data.quantity, requestId })
      .where(eq(s.proposalLines.id, line.id));
  }
  await touchProposal(tx, proposal);
  await writeEvent(tx, actor.id, "proposal_line_added", null, {
    proposalId: proposal.id,
    lineId: line.id,
    siteId: site.id,
    siteName: site.name,
    quantity: data.quantity,
    itemName: line.itemName,
    note: data.note,
    requestId,
    capacityAcknowledged: data.capacityAcknowledged,
    capacityWarnings: warnings,
  });
}
