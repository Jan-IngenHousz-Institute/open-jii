import type { Database } from "../../../../../db/client.server";
import {
	canManageSeedCollection,
	type SeedAuthorization,
} from "../../services/seed-authorization.server";
import { seedRead } from "../../services/seed-store.server";

export function getObservationSettings(
	db: Database,
	authorize: SeedAuthorization,
) {
	return seedRead(authorize, async (scope) => ({
		canEditTypes: await canManageSeedCollection(db, scope),
	}));
}
