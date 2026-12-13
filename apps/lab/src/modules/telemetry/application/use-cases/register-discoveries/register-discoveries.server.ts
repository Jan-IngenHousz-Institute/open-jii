import type { Actor } from "../../../../../common/transaction.server";
import type { Database } from "../../../../../db/client.server";
import { executeWorkflow } from "../../../../equipment/application/services/register-workflow.server";
import { findOpenDiscoveries } from "../../../infrastructure/repositories/discoveries.repository.server";

export async function registerDiscoveries(
	db: Database,
	actor: Actor,
	ids: string[],
) {
	const candidates = await findOpenDiscoveries(db, ids);
	if (candidates.length !== new Set(ids).size)
		throw new Error("One or more candidates changed; refresh the list");
	return executeWorkflow(db, actor, {
		action: "register",
		assets: candidates.map((unit) => ({
			typeKey: unit.kind,
			serialNumber: unit.canonicalId,
			notes: `Discovered in ${unit.catalog}`,
		})),
	});
}
