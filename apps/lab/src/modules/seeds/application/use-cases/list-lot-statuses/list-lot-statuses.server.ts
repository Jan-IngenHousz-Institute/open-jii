import type { Database } from "../../../../../db/client.server";
import {
	type SeedStockFilter,
	seedStockFilterSchema,
} from "../../../core/models/status";
import type { SeedAuthorization } from "../../services/seed-authorization.server";
import { seedRead } from "../../services/seed-store.server";
import { readSeedStatuses } from "../../services/status.server";

export function listLotStatuses(
	db: Database,
	authorize: SeedAuthorization,
	filter: SeedStockFilter = "all",
) {
	return seedRead(authorize, async (scope) => {
		const selected = seedStockFilterSchema.parse(filter);
		const rows = await readSeedStatuses(db, scope);
		return selected === "all"
			? rows
			: rows.filter((row) => row.attention === selected);
	});
}
