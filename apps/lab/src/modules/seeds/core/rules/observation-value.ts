import { z } from "zod";

import { observationDate, observationDecimalSchema } from "../models/observation.ts";
import type { ObservationDefinition, ObservationValue } from "../models/observation.ts";
import { SeedError } from "../models/seed-error.ts";
import {
  formatObservationDecimal,
  observationDecimal,
  observationDecimalScale,
} from "./observation-decimal.ts";

export function validateObservationValue(
  definition: ObservationDefinition,
  input: unknown,
): { value: ObservationValue; numericValue: string | null } {
  let value: ObservationValue;
  let numericValue: string | null = null;
  if (definition.valueKind === "germination") {
    value = z
      .strictObject({
        tested: z.number().int().min(1).max(1_000_000_000),
        germinated: z.number().int().min(0).max(1_000_000_000),
      })
      .parse(input);
    if (value.germinated > value.tested)
      throw new SeedError("Germinated count must not exceed tested count");
    // Round the rational percentage once to ten decimal places, without floats.
    const numerator = BigInt(value.germinated) * 100n * observationDecimalScale;
    numericValue = formatObservationDecimal(
      (numerator + BigInt(value.tested) / 2n) / BigInt(value.tested),
    );
  } else if (definition.valueKind === "number") {
    value = observationDecimalSchema.parse(input);
    numericValue = value;
  } else if (definition.valueKind === "boolean") value = z.boolean().parse(input);
  else if (definition.valueKind === "date") value = observationDate.parse(input);
  else value = z.string().trim().min(1).max(2000).parse(input);
  if (
    numericValue !== null &&
    ((definition.min !== null &&
      observationDecimal(numericValue) < observationDecimal(definition.min)) ||
      (definition.max !== null &&
        observationDecimal(numericValue) > observationDecimal(definition.max)))
  )
    throw new SeedError("Observation value is outside the definition's allowed range");
  return { value, numericValue };
}
