import { eq } from "drizzle-orm";

import type { Actor, Transaction } from "../../../../common/transaction.server.ts";
import type { Database } from "../../../../db/client.server.ts";
import * as s from "../../../../db/schema.ts";
import { isAdministrator } from "../../../identity/core/rules/auth-policy.ts";
import { requireProposalActor } from "./proposal-authorization.server.ts";
export async function proposalRecordById(
  tx: Database | Transaction,
  actor: Actor,
  id: string,
  ownerOnly = false,
) {
  const user = await requireProposalActor(tx, actor);
  const [proposal] = await tx.select().from(s.proposals).where(eq(s.proposals.id, id));
  // Another person's proposal needs administration proved for this request
  // (the actor's role) and the saved admin role.
  if (
    !proposal ||
    (proposal.requesterUserId !== user.id &&
      (ownerOnly || !isAdministrator(actor.role) || !isAdministrator(user.role)))
  )
    throw new Error("Proposal was not found");
  return proposal;
}
