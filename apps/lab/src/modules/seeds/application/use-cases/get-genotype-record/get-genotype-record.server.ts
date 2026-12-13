import { eq } from "drizzle-orm";
import type { Database } from "../../../../../db/client.server";
import * as s from "../../../../../db/schema";
import { SeedError } from "../../../core/models/seed-error";
import { seedWhere } from "../../../infrastructure/repositories/seed-scope.server";
import type { SeedAuthorization } from "../../services/seed-authorization.server";
import { seedRead } from "../../services/seed-store.server";

export function getGenotypeRecord(
	db: Database,
	authorize: SeedAuthorization,
	code: string,
) {
	return seedRead(authorize, async (scope) => {
		const [row] = await db
			.select()
			.from(s.seedGenotypes)
			.where(seedWhere(scope, s.seedGenotypes, eq(s.seedGenotypes.code, code)));
		if (!row) throw new SeedError("Seed record was not found");
		return row;
	});
}
