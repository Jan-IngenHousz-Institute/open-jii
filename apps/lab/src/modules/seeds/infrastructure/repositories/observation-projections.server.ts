import * as s from "../../../../db/schema.ts";
import { observationDefinition } from "../../core/models/observation.ts";

export const browserDefinitionColumns = {
  id: s.seedObservationTypeVersions.id,
  name: s.seedObservationTypeVersions.name,
  valueKind: s.seedObservationTypeVersions.valueKind,
  unit: s.seedObservationTypeVersions.unit,
  min: s.seedObservationTypeVersions.min,
  max: s.seedObservationTypeVersions.max,
  version: s.seedObservationTypeVersions.version,
};

export const browserObservationColumns = {
  id: s.seedObservations.id,
  lotId: s.seedObservations.lotId,
  sowingId: s.seedObservations.sowingId,
  typeId: s.seedObservations.typeId,
  definitionVersionId: s.seedObservations.definitionVersionId,
  observedDate: s.seedObservations.observedDate,
  method: s.seedObservations.method,
  value: s.seedObservations.value,
  numericValue: s.seedObservations.numericValue,
  correctsId: s.seedObservations.correctsId,
  reason: s.seedObservations.reason,
  createdAt: s.seedObservations.createdAt,
  sequence: s.seedObservations.sequence,
  definition: browserDefinitionColumns,
  actorName: s.user.name,
};

export function observationDefinitionOf(
  row: Pick<
    typeof s.seedObservationTypeVersions.$inferSelect,
    "name" | "valueKind" | "unit" | "min" | "max"
  >,
) {
  return observationDefinition.parse({
    name: row.name,
    valueKind: row.valueKind,
    unit: row.unit,
    min: row.min,
    max: row.max,
  });
}
