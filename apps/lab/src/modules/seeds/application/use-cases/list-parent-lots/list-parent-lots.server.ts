import { asc } from "drizzle-orm";
import type { Database } from "../../../../../db/client.server";
import * as s from "../../../../../db/schema";
import { seedWhere } from "../../../infrastructure/repositories/seed-scope.server";
import type { SeedAuthorization } from "../../services/seed-authorization.server";
import { seedRead } from "../../services/seed-store.server";

export function listParentLots(db: Database, authorize: SeedAuthorization) {
	return seedRead(authorize, (scope) =>
		db
			.select({ id: s.seedLots.id, code: s.seedLots.code })
			.from(s.seedLots)
			.where(seedWhere(scope, s.seedLots))
			.orderBy(asc(s.seedLots.code)),
	);
}
