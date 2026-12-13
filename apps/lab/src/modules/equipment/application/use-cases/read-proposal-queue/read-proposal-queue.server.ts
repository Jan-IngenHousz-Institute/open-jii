import { desc, eq, inArray, sql } from "drizzle-orm";

import type { Actor } from "../../../../../common/transaction.server.ts";
import type { Database } from "../../../../../db/client.server.ts";
import * as s from "../../../../../db/schema.ts";
import { proposalLineDelivery } from "../../../core/rules/proposal-delivery.ts";
import { requireProposalAdmin } from "../../services/proposal-authorization.server.ts";
export async function readProposalQueue(db: Database, actor: Actor) {
  return db.transaction(async (tx) => {
    await tx.execute(sql`set transaction isolation level repeatable read, read only`);
    await requireProposalAdmin(tx, actor);
    const proposals = await tx
      .select({ proposal: s.proposals, requester: s.user.name })
      .from(s.proposals)
      .innerJoin(s.user, eq(s.user.id, s.proposals.requesterUserId))
      .where(
        inArray(s.proposals.status, [
          "submitted",
          "changes_requested",
          "approved",
          "declined",
          "closed",
          "cancelled",
        ]),
      )
      .orderBy(desc(s.proposals.updatedAt));
    const lines = await tx.select().from(s.proposalLines);
    const sites = await tx.select().from(s.proposalSites);
    const requests = await tx
      .select()
      .from(s.requests)
      .where(sql`${s.requests.proposalId} IS NOT NULL`);

    const custody = requests.length
      ? await tx
          .select({
            assetId: s.allocations.assetId,
            typeId: s.assets.typeId,
            requestId: s.allocations.requestId,
            status: s.allocations.status,
          })
          .from(s.allocations)
          .innerJoin(s.assets, eq(s.assets.id, s.allocations.assetId))
          .where(
            inArray(
              s.allocations.requestId,
              requests.map((row) => row.id),
            ),
          )
      : [];
    const delivered = proposalLineDelivery(lines, custody);
    return proposals.map(({ proposal, requester }) => ({
      id: proposal.id,
      reference: proposal.reference,
      title: proposal.title,
      status: proposal.status,
      setting: proposal.setting,
      collectOn: proposal.collectOn,
      returnBy: proposal.returnBy,
      requester,
      sites: sites.filter((row) => row.proposalId === proposal.id).map((row) => row.name),
      lines: delivered
        .filter((row) => row.proposalId === proposal.id)
        .map((line) => ({
          id: line.id,
          name: line.itemName,
          requested: line.requestedQuantity,
          approved: line.approvedQuantity,
          delivered: line.delivered,
          kitOnly: line.countRole === "ambit",
        })),
    }));
  });
}
