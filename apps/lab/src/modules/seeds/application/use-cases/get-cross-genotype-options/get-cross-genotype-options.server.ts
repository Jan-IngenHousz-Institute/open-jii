import { asc } from "drizzle-orm";
import type { Database } from "../../../../../db/client.server";
import * as s from "../../../../../db/schema";
import { seedCrossGenotypeLotInput } from "../../../core/models/genotype-assignment";
import { seedWhere } from "../../../infrastructure/repositories/seed-scope.server";
import { crossGenotypeEligibility } from "../../services/genotype-assignment.server";
import type { SeedAuthorization } from "../../services/seed-authorization.server";
import { seedRead } from "../../services/seed-store.server";

export function getCrossGenotypeOptions(
	db: Database,
	authorize: SeedAuthorization,
	lotId: string,
) {
	return seedRead(authorize, async (scope) => {
		const data = seedCrossGenotypeLotInput.parse({ lotId });
		const eligible = await crossGenotypeEligibility(db, scope, data.lotId);
		return {
			canAssignGenotype: eligible !== null,
			genotypes: eligible
				? await db
						.select({
							id: s.seedGenotypes.id,
							code: s.seedGenotypes.code,
							name: s.seedGenotypes.name,
						})
						.from(s.seedGenotypes)
						.where(seedWhere(scope, s.seedGenotypes))
						.orderBy(asc(s.seedGenotypes.code))
				: [],
		};
	});
}
