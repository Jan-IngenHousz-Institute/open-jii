import { eq } from "drizzle-orm";

import type { Database } from "../../../../../db/client.server.ts";
import * as s from "../../../../../db/schema.ts";
import { observationTypeInput } from "../../../core/models/observation.ts";
import { SeedError } from "../../../core/models/seed-error.ts";
import { seedWhere } from "../../../infrastructure/repositories/seed-scope.server.ts";
import {
  observationOwnerFields,
  runObservationCommand,
} from "../../services/observation-command.server.ts";
import { createObservationDefinitionRecord } from "../../services/observation-definition.server.ts";
import type { SeedAuthorization } from "../../services/seed-authorization.server.ts";

export async function saveObservationType(
  db: Database,
  authorize: SeedAuthorization,
  input: unknown,
) {
  const data = observationTypeInput.parse(input);
  return runObservationCommand(
    db,
    authorize,
    data.requestId,
    "observation_type_save",
    data,
    async (tx, scope) => {
      if (!data.typeId)
        return {
          id: (await createObservationDefinitionRecord(tx, scope, data.definition)).typeId,
        };
      const [type] = await tx
        .select()
        .from(s.seedObservationTypes)
        .where(
          seedWhere(scope, s.seedObservationTypes, eq(s.seedObservationTypes.id, data.typeId)),
        );
      if (!type) throw new SeedError("Seed record was not found");
      if (type.builtinKey)
        throw new SeedError("The provided germination definition cannot be edited");
      if (type.currentVersionId !== data.expectedVersionId)
        throw new SeedError("Definition changed. Reload before saving a new version");
      const [prior] = await tx
        .select()
        .from(s.seedObservationTypeVersions)
        .where(
          seedWhere(
            scope,
            s.seedObservationTypeVersions,
            eq(s.seedObservationTypeVersions.id, data.expectedVersionId ?? ""),
          ),
        );
      if (!prior) throw new SeedError("Seed record was not found");
      const [version] = await tx
        .insert(s.seedObservationTypeVersions)
        .values({
          ...observationOwnerFields(scope),
          ...data.definition,
          typeId: type.id,
          version: prior.version + 1,
        })
        .returning();
      await tx
        .update(s.seedObservationTypes)
        .set({ currentVersionId: version.id })
        .where(seedWhere(scope, s.seedObservationTypes, eq(s.seedObservationTypes.id, type.id)));
      await tx.insert(s.seedEvents).values({
        ...observationOwnerFields(scope),
        kind: "observation_type_versioned",
        payload: { typeId: type.id, definitionVersionId: version.id },
      });
      return { id: type.id };
    },
    { managerOnly: true },
  );
}
