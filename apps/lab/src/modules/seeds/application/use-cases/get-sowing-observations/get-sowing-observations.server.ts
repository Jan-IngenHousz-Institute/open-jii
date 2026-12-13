import type { Database } from "../../../../../db/client.server";
import type { SeedAuthorization } from "../../services/seed-authorization.server";
import { seedRead } from "../../services/seed-store.server";
import { readSeedSowingObservations } from "../../services/sowing-observations.server";

export function getSowingObservations(
	db: Database,
	authorize: SeedAuthorization,
	sowingId: string,
) {
	return seedRead(
		authorize,
		async (scope) =>
			(await readSeedSowingObservations(db, scope, [sowingId]))[0],
	);
}
