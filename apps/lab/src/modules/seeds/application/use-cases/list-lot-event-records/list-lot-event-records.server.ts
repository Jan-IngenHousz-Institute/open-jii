import { desc, eq } from "drizzle-orm";
import type { Database } from "../../../../../db/client.server";
import * as s from "../../../../../db/schema";
import { seedWhere } from "../../../infrastructure/repositories/seed-scope.server";
import type { SeedAuthorization } from "../../services/seed-authorization.server";
import { seedRead } from "../../services/seed-store.server";

export function listLotEventRecords(
	db: Database,
	authorize: SeedAuthorization,
	lotId: string,
) {
	return seedRead(authorize, (scope) =>
		db
			.select()
			.from(s.seedEvents)
			.where(seedWhere(scope, s.seedEvents, eq(s.seedEvents.lotId, lotId)))
			.orderBy(desc(s.seedEvents.sequence)),
	);
}
