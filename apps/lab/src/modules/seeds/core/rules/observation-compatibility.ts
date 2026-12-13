import type { ObservationDefinition } from "../models/observation.ts";

export function observationCompatibilityKey(
  definition: Pick<ObservationDefinition, "valueKind" | "unit">,
) {
  return JSON.stringify([definition.valueKind, definition.unit]);
}
