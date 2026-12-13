import { asc } from "drizzle-orm";
import type { Database } from "../../../../../db/client.server";
import * as s from "../../../../../db/schema";
import { genotypeFields } from "../../../infrastructure/repositories/registration-projections.server";
import { seedWhere } from "../../../infrastructure/repositories/seed-scope.server";
import type { SeedAuthorization } from "../../services/seed-authorization.server";
import { seedRead } from "../../services/seed-store.server";

export function listGenotypes(db: Database, authorize: SeedAuthorization) {
	return seedRead(authorize, (scope) =>
		db
			.select(genotypeFields)
			.from(s.seedGenotypes)
			.where(seedWhere(scope, s.seedGenotypes))
			.orderBy(asc(s.seedGenotypes.code)),
	);
}
