import { asc, eq } from "drizzle-orm";
import type { Database } from "../../../../../db/client.server";
import * as s from "../../../../../db/schema";
import { SeedError } from "../../../core/models/seed-error";
import {
	genotypeFields,
	lotFields,
} from "../../../infrastructure/repositories/registration-projections.server";
import { seedWhere } from "../../../infrastructure/repositories/seed-scope.server";
import type { SeedAuthorization } from "../../services/seed-authorization.server";
import { seedRead } from "../../services/seed-store.server";

export function getGenotypeDetails(
	db: Database,
	authorize: SeedAuthorization,
	code: string,
) {
	return seedRead(authorize, async (scope) => {
		const [genotype] = await db
			.select(genotypeFields)
			.from(s.seedGenotypes)
			.where(seedWhere(scope, s.seedGenotypes, eq(s.seedGenotypes.code, code)));
		if (!genotype) throw new SeedError("Seed record was not found");
		const lots = await db
			.select(lotFields)
			.from(s.seedLots)
			.where(
				seedWhere(scope, s.seedLots, eq(s.seedLots.genotypeId, genotype.id)),
			)
			.orderBy(asc(s.seedLots.code));
		return { genotype, lots };
	});
}
