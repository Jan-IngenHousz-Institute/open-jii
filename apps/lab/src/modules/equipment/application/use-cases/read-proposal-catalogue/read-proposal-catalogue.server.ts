import type { Actor } from "../../../../../common/transaction.server";
import type { Database } from "../../../../../db/client.server";
import { readProposalConfiguration } from "../../../infrastructure/repositories/proposal-configuration.repository.server";
import { requireProposalActor } from "../../services/proposal-authorization.server";
export async function readProposalCatalogue(db: Database, actor: Actor) {
	await requireProposalActor(db, actor);
	const { types, consumables, projects, parameters } =
		await readProposalConfiguration(db);
	return { types, consumables, projects, parameters };
}
