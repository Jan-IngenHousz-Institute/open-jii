import { and, eq } from "drizzle-orm";
import type { Database } from "../../../../../db/client.server";
import * as s from "../../../../../db/schema";
import { SeedError } from "../../../core/models/seed-error";
import type { SeedAuthorization } from "../../services/seed-authorization.server";
import { seedRead } from "../../services/seed-store.server";

export function getCollectionRecord(
	db: Database,
	authorize: SeedAuthorization,
) {
	return seedRead(authorize, async (scope) => {
		const [row] = await db
			.select()
			.from(s.seedCollections)
			.where(
				and(
					eq(s.seedCollections.organizationId, scope.organizationId),
					eq(s.seedCollections.id, scope.collectionId),
				),
			);
		if (!row) throw new SeedError("Seeds are unavailable");
		return row;
	});
}
