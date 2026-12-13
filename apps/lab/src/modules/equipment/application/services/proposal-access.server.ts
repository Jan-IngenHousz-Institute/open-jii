import { eq } from "drizzle-orm";
import type { Actor, Transaction } from "../../../../common/transaction.server";
import type { Database } from "../../../../db/client.server";
import * as s from "../../../../db/schema";
import { isAdministrator } from "../../../identity/core/rules/auth-policy";
import { requireProposalActor } from "./proposal-authorization.server";
export async function proposalRecordById(
	tx: Database | Transaction,
	actor: Actor,
	id: string,
	ownerOnly = false,
) {
	const user = await requireProposalActor(tx, actor);
	const [proposal] = await tx
		.select()
		.from(s.proposals)
		.where(eq(s.proposals.id, id));
	// Another person's proposal needs administration proved for this request
	// (the actor's role) and the saved admin role.
	if (
		!proposal ||
		(proposal.requesterUserId !== user.id &&
			(ownerOnly ||
				!isAdministrator(actor.role) ||
				!isAdministrator(user.role)))
	)
		throw new Error("Proposal was not found");
	return proposal;
}
