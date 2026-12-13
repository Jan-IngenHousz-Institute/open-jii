import type { Actor, Transaction } from "../../../../common/transaction.server";
import type { Database } from "../../../../db/client.server";
import { requireRole } from "../../../identity/core/rules/auth-policy";
import { requireProposalActor } from "./proposal-authorization.server";
export async function requireKitRuleAdministrator(
	tx: Database | Transaction,
	actor: Actor,
) {
	const user = await requireProposalActor(tx, actor);
	requireRole(user.role, "admin");
}
