import { eq } from "drizzle-orm";
import type { Transaction } from "../../../../common/transaction.server";
import type { Database } from "../../../../db/client.server";
import * as s from "../../../../db/schema";
import type { SeedScope } from "../../core/models/seed-access";
import { SeedError } from "../../core/models/seed-error";
import { seedWhere } from "../../infrastructure/repositories/seed-scope.server";

export async function crossGenotypeEligibility(
	db: Database | Transaction,
	scope: SeedScope,
	lotId: string,
) {
	const [lot] = await db
		.select({
			lotId: s.seedLots.id,
			genotypeId: s.seedLots.genotypeId,
			crossId: s.seedHarvests.id,
			kind: s.seedHarvests.kind,
		})
		.from(s.seedLots)
		.leftJoin(
			s.seedHarvests,
			seedWhere(scope, s.seedHarvests, eq(s.seedHarvests.lotId, s.seedLots.id)),
		)
		.where(seedWhere(scope, s.seedLots, eq(s.seedLots.id, lotId)));
	if (!lot) throw new SeedError("Seed record was not found");
	return lot.genotypeId === null && lot.crossId && lot.kind === "cross"
		? { lotId: lot.lotId, crossId: lot.crossId }
		: null;
}
