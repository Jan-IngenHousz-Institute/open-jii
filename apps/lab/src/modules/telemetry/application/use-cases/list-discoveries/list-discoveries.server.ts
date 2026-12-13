import type { Database } from "../../../../../db/client.server.ts";
import {
	listOpenDiscoveries,
	listRegisteredSerials,
} from "../../../infrastructure/repositories/discoveries.repository.server.ts";

export async function listDiscoveries(db: Database) {
	const [candidates, registered] = await Promise.all([
		listOpenDiscoveries(db),
		listRegisteredSerials(db),
	]);
	const existing = new Set(
		registered.map((unit) => `${unit.kind}:${unit.serial}`),
	);
	return candidates.filter(
		(unit) => !existing.has(`${unit.kind}:${unit.canonicalId}`),
	);
}
