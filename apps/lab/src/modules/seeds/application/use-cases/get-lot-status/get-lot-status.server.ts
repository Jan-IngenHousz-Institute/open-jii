import type { Database } from "../../../../../db/client.server";
import { SeedError } from "../../../core/models/seed-error";
import type { SeedAuthorization } from "../../services/seed-authorization.server";
import { seedRead } from "../../services/seed-store.server";
import { readSeedStatuses } from "../../services/status.server";

export function getLotStatus(
	db: Database,
	authorize: SeedAuthorization,
	lotId: string,
) {
	return seedRead(authorize, async (scope) => {
		const [row] = await readSeedStatuses(db, scope, lotId);
		if (!row) throw new SeedError("Seed record was not found");
		return row;
	});
}
