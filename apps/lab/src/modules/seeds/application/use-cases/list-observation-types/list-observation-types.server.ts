import { and, eq } from "drizzle-orm";
import type { Database } from "../../../../../db/client.server";
import * as s from "../../../../../db/schema";
import { observationCompatibilityKey } from "../../../core/rules/observation-compatibility";
import {
	browserDefinitionColumns,
	observationDefinitionOf,
} from "../../../infrastructure/repositories/observation-projections.server";
import { seedWhere } from "../../../infrastructure/repositories/seed-scope.server";
import type { SeedAuthorization } from "../../services/seed-authorization.server";
import { seedRead } from "../../services/seed-store.server";

export function listObservationTypes(
	db: Database,
	authorize: SeedAuthorization,
) {
	return seedRead(authorize, async (scope) => {
		const rows = await db
			.select({
				...browserDefinitionColumns,
				typeId: s.seedObservationTypes.id,
				builtinKey: s.seedObservationTypes.builtinKey,
			})
			.from(s.seedObservationTypes)
			.innerJoin(
				s.seedObservationTypeVersions,
				and(
					eq(
						s.seedObservationTypeVersions.organizationId,
						s.seedObservationTypes.organizationId,
					),
					eq(
						s.seedObservationTypeVersions.collectionId,
						s.seedObservationTypes.collectionId,
					),
					eq(
						s.seedObservationTypeVersions.id,
						s.seedObservationTypes.currentVersionId,
					),
				),
			)
			.where(seedWhere(scope, s.seedObservationTypes))
			.orderBy(s.seedObservationTypeVersions.name);
		return rows.map((row) => ({
			...row,
			...observationDefinitionOf(row),
			compatibilityKey: observationCompatibilityKey(row),
		}));
	});
}
