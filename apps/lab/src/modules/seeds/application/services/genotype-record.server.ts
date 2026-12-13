import { randomUUID } from "node:crypto";
import type { Transaction } from "../../../../common/transaction.server";
import { seedGenotypes } from "../../../../db/schema";
import { seedGenotypeFieldsSchema } from "../../core/models/registration";
import type { SeedScope } from "../../core/models/seed-access";
import { allocateSeedRecordCode } from "../../infrastructure/repositories/seed-codes.repository.server";
import { seedTransactionState } from "./seed-store.server";

export async function createSeedGenotypeRecord(
	tx: Transaction,
	scope: SeedScope,
	input: unknown,
	id: string = randomUUID(),
) {
	seedTransactionState(tx);
	const fields = seedGenotypeFieldsSchema.strict().parse(input);
	const [record] = await tx
		.insert(seedGenotypes)
		.values({
			...fields,
			id,
			organizationId: scope.organizationId,
			collectionId: scope.collectionId,
			actorId: scope.actorId,
			code: await allocateSeedRecordCode(tx, scope, "genotype"),
		})
		.returning({ id: seedGenotypes.id, code: seedGenotypes.code });
	return record;
}
