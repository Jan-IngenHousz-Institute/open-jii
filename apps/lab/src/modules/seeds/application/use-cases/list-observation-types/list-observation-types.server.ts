import { and, eq } from "drizzle-orm";

import type { Database } from "../../../../../db/client.server.ts";
import * as s from "../../../../../db/schema.ts";
import { observationCompatibilityKey } from "../../../core/rules/observation-compatibility.ts";
import {
  browserDefinitionColumns,
  observationDefinitionOf,
} from "../../../infrastructure/repositories/observation-projections.server.ts";
import { seedWhere } from "../../../infrastructure/repositories/seed-scope.server.ts";
import type { SeedAuthorization } from "../../services/seed-authorization.server.ts";
import { seedRead } from "../../services/seed-store.server.ts";

export function listObservationTypes(db: Database, authorize: SeedAuthorization) {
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
          eq(s.seedObservationTypeVersions.organizationId, s.seedObservationTypes.organizationId),
          eq(s.seedObservationTypeVersions.collectionId, s.seedObservationTypes.collectionId),
          eq(s.seedObservationTypeVersions.id, s.seedObservationTypes.currentVersionId),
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
