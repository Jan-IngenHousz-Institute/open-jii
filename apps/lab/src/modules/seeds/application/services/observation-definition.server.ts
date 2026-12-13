import { eq } from "drizzle-orm";
import type { Transaction } from "../../../../common/transaction.server";
import * as s from "../../../../db/schema";
import type { germinationDefinition } from "../../core/models/observation";
import type { SeedScope } from "../../core/models/seed-access";
import { seedWhere } from "../../infrastructure/repositories/seed-scope.server";
import { observationOwnerFields } from "./observation-command.server";

export async function createObservationDefinitionRecord(
	tx: Transaction,
	scope: SeedScope,
	definition: typeof germinationDefinition,
	builtinKey: string | null = null,
) {
	const [type] = await tx
		.insert(s.seedObservationTypes)
		.values({ ...observationOwnerFields(scope), builtinKey })
		.returning();
	const [version] = await tx
		.insert(s.seedObservationTypeVersions)
		.values({
			...observationOwnerFields(scope),
			...definition,
			typeId: type.id,
			version: 1,
		})
		.returning();
	await tx
		.update(s.seedObservationTypes)
		.set({ currentVersionId: version.id })
		.where(
			seedWhere(
				scope,
				s.seedObservationTypes,
				eq(s.seedObservationTypes.id, type.id),
			),
		);
	await tx.insert(s.seedEvents).values({
		...observationOwnerFields(scope),
		kind: "observation_type_created",
		payload: { typeId: type.id, definitionVersionId: version.id },
	});
	return version;
}
