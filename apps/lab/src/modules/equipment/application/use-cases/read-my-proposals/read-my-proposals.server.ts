import { desc, eq } from "drizzle-orm";

import type { Actor } from "../../../../../common/transaction.server.ts";
import type { Database } from "../../../../../db/client.server.ts";
import * as s from "../../../../../db/schema.ts";
import { requireProposalActor } from "../../services/proposal-authorization.server.ts";
export async function readMyProposals(db: Database, actor: Actor) {
  await requireProposalActor(db, actor);
  const rows = await db
    .select()
    .from(s.proposals)
    .where(eq(s.proposals.requesterUserId, actor.id))
    .orderBy(desc(s.proposals.updatedAt));
  const sites = await db
    .select({ proposalId: s.proposalSites.proposalId })
    .from(s.proposalSites)
    .innerJoin(s.proposals, eq(s.proposalSites.proposalId, s.proposals.id))
    .where(eq(s.proposals.requesterUserId, actor.id));
  return rows.map((row) => ({
    id: row.id,
    reference: row.reference,
    title: row.draftState?.answers.title || row.title || "Untitled proposal",
    setting: row.draftState?.answers.setting ?? row.setting,
    collectOn: row.draftState?.answers.collectOn ?? row.collectOn,
    returnBy: row.draftState?.answers.returnBy ?? row.returnBy,
    status: row.status,
    sites:
      row.draftState?.answers.sites.length ??
      sites.filter((site) => site.proposalId === row.id).length,
    version: row.version,
    updatedAt: row.updatedAt,
  }));
}
