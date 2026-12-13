import { asc, eq } from "drizzle-orm";
import type { Database } from "../../../../../db/client.server";
import * as s from "../../../../../db/schema";
import { seedWhere } from "../../../infrastructure/repositories/seed-scope.server";
import type { SeedAuthorization } from "../../services/seed-authorization.server";
import { seedRead } from "../../services/seed-store.server";

export function listLotRecords(
	db: Database,
	authorize: SeedAuthorization,
	genotypeId?: string,
) {
	return seedRead(authorize, (scope) =>
		db
			.select()
			.from(s.seedLots)
			.where(
				seedWhere(
					scope,
					s.seedLots,
					genotypeId ? eq(s.seedLots.genotypeId, genotypeId) : undefined,
				),
			)
			.orderBy(asc(s.seedLots.code)),
	);
}
