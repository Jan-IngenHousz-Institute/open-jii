import type { Database } from "../../../../../db/client.server";
import * as s from "../../../../../db/schema";
import { SeedError } from "../../../core/models/seed-error";
import { storedStockThreshold } from "../../../core/rules/status-threshold";
import {
	canManageSeedCollection,
	type SeedAuthorization,
} from "../../services/seed-authorization.server";
import { seedRead } from "../../services/seed-store.server";
import { statusCollectionWhere } from "../../services/status.server";

export function getStatusSettings(db: Database, authorize: SeedAuthorization) {
	return seedRead(authorize, async (scope) => {
		const [row] = await db
			.select({
				grams: s.seedCollections.defaultLowGrams,
				seeds: s.seedCollections.defaultLowSeeds,
			})
			.from(s.seedCollections)
			.where(statusCollectionWhere(scope));
		if (!row) throw new SeedError("Seeds are unavailable");
		return {
			grams: storedStockThreshold(row.grams, "grams"),
			seeds: storedStockThreshold(row.seeds, "seeds"),
			canEditDefaults: await canManageSeedCollection(db, scope),
		};
	});
}
