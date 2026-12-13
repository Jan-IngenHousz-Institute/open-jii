import { z } from "zod";

import { formatObservationDecimal, observationDecimal } from "../rules/observation-decimal.ts";

export const observationDecimalSchema = z
  .string()
  .refine(
    (value) => {
      try {
        observationDecimal(value);
        return true;
      } catch {
        return false;
      }
    },
    { message: "Use a bounded decimal without exponent notation", abort: true },
  )
  .transform((value) => formatObservationDecimal(observationDecimal(value)));

export const observationDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((value) => {
    const date = new Date(`${value}T00:00:00Z`);
    return (
      Number.isFinite(date.getTime()) &&
      date.toISOString().slice(0, 10) === value &&
      value >= "0001-01-01"
    );
  }, "Use a valid calendar date");

export const observationDefinition = z
  .strictObject({
    name: z.string().trim().min(1).max(100),
    valueKind: z.enum(["text", "number", "boolean", "date", "germination"]),
    unit: z.string().trim().max(40).nullable().default(null),
    min: observationDecimalSchema.nullable().default(null),
    max: observationDecimalSchema.nullable().default(null),
  })
  .superRefine((value, context) => {
    if (
      !["number", "germination"].includes(value.valueKind) &&
      (value.min !== null || value.max !== null || value.unit !== null)
    )
      context.addIssue({
        code: "custom",
        message: "Units and ranges apply only to numeric observations",
      });
    if (
      value.min !== null &&
      value.max !== null &&
      observationDecimal(value.min) > observationDecimal(value.max)
    )
      context.addIssue({
        code: "custom",
        message: "Minimum must not exceed maximum",
      });
    if (
      value.valueKind === "germination" &&
      (value.unit !== "%" || value.min !== "0" || value.max !== "100")
    )
      context.addIssue({
        code: "custom",
        message: "Germination uses percent and the range 0 to 100",
      });
  });

export type ObservationDefinition = z.infer<typeof observationDefinition>;

export type ObservationValue = string | boolean | { tested: number; germinated: number };

export const germinationDefinition: ObservationDefinition = {
  name: "Germination",
  valueKind: "germination",
  unit: "%",
  min: "0",
  max: "100",
};

export const observationTypeInput = z
  .strictObject({
    requestId: z.uuid(),
    typeId: z.uuid().optional(),
    expectedVersionId: z.uuid().optional(),
    definition: observationDefinition,
  })
  .refine(
    (value) => Boolean(value.typeId) === Boolean(value.expectedVersionId),
    "Editing requires the current definition version",
  );

export const observationInput = z
  .strictObject({
    requestId: z.uuid(),
    lotId: z.uuid().optional(),
    sowingId: z.uuid().optional(),
    definitionVersionId: z.union([z.uuid(), z.literal("germination")]),
    observedDate: observationDate,
    method: z.string().trim().min(1).max(1000),
    value: z.union([
      z.string().max(2000),
      z.boolean(),
      z.strictObject({ tested: z.number(), germinated: z.number() }),
    ]),
    correctsId: z.uuid().optional(),
    reason: z.string().trim().min(1).max(1000).optional(),
  })
  .refine(
    (value) => Boolean(value.lotId) !== Boolean(value.sowingId),
    "Choose exactly one lot or confirmed sowing",
  )
  .refine(
    (value) => Boolean(value.correctsId) === Boolean(value.reason),
    "A correction requires the original observation and a reason",
  );

export const observationNumericFilter = z
  .strictObject({
    typeId: z.uuid(),
    compatibilityKey: z.string().min(1).max(200),
    min: observationDecimalSchema.optional(),
    max: observationDecimalSchema.optional(),
  })
  .refine(
    (value) =>
      value.min === undefined ||
      value.max === undefined ||
      observationDecimal(value.min) <= observationDecimal(value.max),
    "Minimum must not exceed maximum",
  );
