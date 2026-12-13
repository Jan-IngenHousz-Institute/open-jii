import type { Database } from "../../../../../db/client.server";
import {
	type SeedFinderInput,
	seedFinderInput,
} from "../../../core/models/finder";
import { readLotFinder } from "../../services/finder.server";
import type { SeedAuthorization } from "../../services/seed-authorization.server";
import { seedRead } from "../../services/seed-store.server";

export function findLots(
	db: Database,
	authorize: SeedAuthorization,
	input: SeedFinderInput,
) {
	const filters = seedFinderInput.parse(input);
	return seedRead(authorize, (scope) =>
		db.transaction((tx) => readLotFinder(tx, scope, filters), {
			isolationLevel: "repeatable read",
			accessMode: "read only",
		}),
	);
}
