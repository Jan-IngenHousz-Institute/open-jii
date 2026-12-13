import { and, eq } from "drizzle-orm";
import { z } from "zod";

import type { Transaction } from "../../../../../common/transaction.server.ts";
import type { Database } from "../../../../../db/client.server.ts";
import * as s from "../../../../../db/schema.ts";
import { germinationDefinition, observationInput } from "../../../core/models/observation.ts";
import type { SeedScope } from "../../../core/models/seed-access.ts";
import { SeedError } from "../../../core/models/seed-error.ts";
import { validateObservationValue } from "../../../core/rules/observation-value.ts";
import { observationDefinitionOf } from "../../../infrastructure/repositories/observation-projections.server.ts";
import { seedWhere } from "../../../infrastructure/repositories/seed-scope.server.ts";
import {
  observationOwnerFields,
  runObservationCommand,
} from "../../services/observation-command.server.ts";
import { createObservationDefinitionRecord } from "../../services/observation-definition.server.ts";
import { readObservationSowingTargets } from "../../services/observation-read.server.ts";
import type { SeedAuthorization } from "../../services/seed-authorization.server.ts";

async function germinationVersion(tx: Transaction, scope: SeedScope) {
  const [type] = await tx
    .select()
    .from(s.seedObservationTypes)
    .where(
      seedWhere(
        scope,
        s.seedObservationTypes,
        eq(s.seedObservationTypes.builtinKey, "germination"),
      ),
    );
  if (!type)
    return createObservationDefinitionRecord(tx, scope, germinationDefinition, "germination");
  const [version] = await tx
    .select()
    .from(s.seedObservationTypeVersions)
    .where(
      seedWhere(
        scope,
        s.seedObservationTypeVersions,
        eq(
          s.seedObservationTypeVersions.id,
          type.currentVersionId ?? "00000000-0000-0000-0000-000000000000",
        ),
      ),
    );
  if (!version) throw new SeedError("Observation definition is unavailable");
  return version;
}

export async function recordObservation(
  db: Database,
  authorize: SeedAuthorization,
  input: unknown,
) {
  const data = observationInput.parse(input);
  return runObservationCommand(
    db,
    authorize,
    data.requestId,
    "observation_record",
    data,
    async (tx, scope) => {
      if (data.lotId) {
        const [lot] = await tx
          .select({ id: s.seedLots.id })
          .from(s.seedLots)
          .where(seedWhere(scope, s.seedLots, eq(s.seedLots.id, data.lotId)));
        if (!lot) throw new SeedError("Seed record was not found");
      } else if (
        !(await readObservationSowingTargets(tx, scope, [z.uuid().parse(data.sowingId)])).length
      )
        throw new SeedError("Seed record was not found");
      const targetPredicate = data.lotId
        ? eq(s.seedObservations.lotId, data.lotId)
        : eq(s.seedObservations.sowingId, z.uuid().parse(data.sowingId));
      const [version] =
        data.definitionVersionId === "germination"
          ? [await germinationVersion(tx, scope)]
          : await tx
              .select()
              .from(s.seedObservationTypeVersions)
              .where(
                seedWhere(
                  scope,
                  s.seedObservationTypeVersions,
                  eq(s.seedObservationTypeVersions.id, data.definitionVersionId),
                ),
              );
      if (!version) throw new SeedError("Seed record was not found");
      if (data.correctsId) {
        const [original] = await tx
          .select()
          .from(s.seedObservations)
          .where(
            seedWhere(
              scope,
              s.seedObservations,
              and(eq(s.seedObservations.id, data.correctsId), targetPredicate),
            ),
          );
        if (!original) throw new SeedError("Seed record was not found");
        if (original.definitionVersionId !== version.id)
          throw new SeedError("A correction must use the original definition version");
        const [corrected] = await tx
          .select({ id: s.seedObservations.id })
          .from(s.seedObservations)
          .where(
            seedWhere(scope, s.seedObservations, eq(s.seedObservations.correctsId, original.id)),
          );
        if (corrected)
          throw new SeedError(
            "This observation was already corrected. Correct its replacement instead",
          );
      } else {
        const [type] = await tx
          .select()
          .from(s.seedObservationTypes)
          .where(
            seedWhere(scope, s.seedObservationTypes, eq(s.seedObservationTypes.id, version.typeId)),
          );
        if (type?.currentVersionId !== version.id)
          throw new SeedError("Definition changed. Reload before recording an observation");
      }
      let validated: ReturnType<typeof validateObservationValue>;
      try {
        validated = validateObservationValue(observationDefinitionOf(version), data.value);
      } catch (error) {
        if (error instanceof SeedError) throw error;
        throw new SeedError("Value does not match the observation definition");
      }
      const [observation] = await tx
        .insert(s.seedObservations)
        .values({
          ...observationOwnerFields(scope),
          lotId: data.lotId ?? null,
          sowingId: data.sowingId ?? null,
          typeId: version.typeId,
          definitionVersionId: version.id,
          observedDate: data.observedDate,
          method: data.method,
          ...validated,
          correctsId: data.correctsId,
          reason: data.reason,
        })
        .returning();
      await tx.insert(s.seedEvents).values({
        ...observationOwnerFields(scope),
        kind: data.correctsId ? "observation_corrected" : "observation_recorded",
        lotId: data.lotId ?? null,
        payload: {
          observationId: observation.id,
          ...(data.sowingId ? { sowingId: data.sowingId } : {}),
          typeId: version.typeId,
          definitionVersionId: version.id,
          ...(data.correctsId ? { correctsObservationId: data.correctsId } : {}),
        },
        reason: data.reason,
      });
      return { id: observation.id };
    },
  );
}
