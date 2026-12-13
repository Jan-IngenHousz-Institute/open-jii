import { and, eq } from "drizzle-orm";

import type { Actor, Transaction } from "../../../../../common/transaction.server.ts";
import * as s from "../../../../../db/schema.ts";
import type { ProposalRecord, ReviewProposalData } from "../../../core/models/proposal.ts";
import { touchProposal } from "../../services/proposal-revision.server.ts";
import { writeEvent } from "../../services/register-events.server.ts";
export async function linkProposalSite(
  tx: Transaction,
  actor: Actor,
  proposal: ProposalRecord,
  data: Extract<ReviewProposalData, { action: "linkSite" }>,
) {
  if (proposal.status !== "submitted")
    throw new Error("Link sites while reviewing a submitted proposal");
  const [site] = await tx
    .select()
    .from(s.proposalSites)
    .where(and(eq(s.proposalSites.id, data.siteId), eq(s.proposalSites.proposalId, proposal.id)));
  if (!site) throw new Error("Proposal site was not found");
  let locationId = data.locationId;
  if (locationId) {
    const [location] = await tx.select().from(s.locations).where(eq(s.locations.id, locationId));
    if (!location) throw new Error("Location was not found");
  } else {
    const [location] = await tx
      .insert(s.locations)
      .values({ name: site.name, kind: "field_site", address: site.place })
      .returning();
    locationId = location.id;
    await writeEvent(tx, actor.id, "location_created", null, {
      locationId,
      name: location.name,
      kind: location.kind,
      proposalId: proposal.id,
    });
  }
  await tx.update(s.proposalSites).set({ locationId }).where(eq(s.proposalSites.id, site.id));
  await touchProposal(tx, proposal);
  await writeEvent(tx, actor.id, "proposal_site_linked", null, {
    proposalId: proposal.id,
    siteId: site.id,
    before: site.locationId,
    locationId,
  });
}
