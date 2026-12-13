import type { Actor, Transaction } from "../../../../common/transaction.server.ts";
import type { Database } from "../../../../db/client.server.ts";
import { requireRole } from "../../../identity/core/rules/auth-policy.ts";
import { requireProposalActor } from "./proposal-authorization.server.ts";
export async function requireKitRuleAdministrator(
	tx: Database | Transaction,
	actor: Actor,
) {
	const user = await requireProposalActor(tx, actor);
	requireRole(user.role, "admin");
}
