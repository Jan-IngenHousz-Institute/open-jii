import { desc } from "drizzle-orm";
import type { Database } from "../../../../../db/client.server";
import * as s from "../../../../../db/schema";
import { seedWhere } from "../../../infrastructure/repositories/seed-scope.server";
import { trialFields } from "../../../infrastructure/repositories/trial-projections.server";
import type { SeedAuthorization } from "../../services/seed-authorization.server";
import { seedRead } from "../../services/seed-store.server";

export function listTrials(db: Database, authorize: SeedAuthorization) {
	return seedRead(authorize, (scope) =>
		db
			.select(trialFields)
			.from(s.seedTrials)
			.where(seedWhere(scope, s.seedTrials))
			.orderBy(desc(s.seedTrials.createdAt)),
	);
}
