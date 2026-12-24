import { z } from "zod";

export const zErrorResponse = z.object({
  message: z.string(),
});

export type ErrorResponse = z.infer<typeof zErrorResponse>;

/** The values of a `UNIT_MISMATCH` refusal: the unit on the port is not the device the request names. */
export const zUnitMismatchDetails = z.object({
  deviceSerial: z.string(),
  reportedSerial: z.string(),
});

const zBlockName = z.object({ block: z.string() });
const zCoefficientName = z.object({ coefficient: z.string() });

/** Values of an output schema check on one coefficient that found a number past its bound. */
export const zCoefficientBelowMinDetails = z.object({
  coefficient: z.string(),
  value: z.number(),
  min: z.number(),
});
export const zCoefficientAboveMaxDetails = z.object({
  coefficient: z.string(),
  value: z.number(),
  max: z.number(),
});
export const zCoefficientWrongLengthDetails = z.object({
  coefficient: z.string(),
  length: z.number(),
  expected: z.number(),
});
export const zCoefficientNotIntegerDetails = z.object({
  coefficient: z.string(),
  value: z.number(),
});

/**
 * The output schema's checks, one code each.
 */
const OUTPUT_SCHEMA_CHECKS = {
  SCHEMA_BLOCK_MISSING: zBlockName,
  SCHEMA_BLOCK_UNDECLARED: zBlockName,
  COEFFICIENT_MISSING: zCoefficientName,
  COEFFICIENT_UNDECLARED: zCoefficientName,
  COEFFICIENT_NOT_FINITE: zCoefficientName,
  COEFFICIENT_NOT_LIST: zCoefficientName,
  COEFFICIENT_WRONG_LENGTH: zCoefficientWrongLengthDetails,
  COEFFICIENT_NOT_INTEGER: zCoefficientNotIntegerDetails,
  COEFFICIENT_BELOW_MIN: zCoefficientBelowMinDetails,
  COEFFICIENT_ABOVE_MAX: zCoefficientAboveMaxDetails,
} satisfies Record<string, z.ZodObject>;

function checkOf<C extends string, V extends z.ZodObject>(code: C, values: V) {
  return z.object({ code: z.literal(code), values });
}

/** One failed output schema check: its code and the values its sentence needs. */
export const zOutputSchemaCheck = z.discriminatedUnion("code", [
  checkOf("SCHEMA_BLOCK_MISSING", OUTPUT_SCHEMA_CHECKS.SCHEMA_BLOCK_MISSING),
  checkOf("SCHEMA_BLOCK_UNDECLARED", OUTPUT_SCHEMA_CHECKS.SCHEMA_BLOCK_UNDECLARED),
  checkOf("COEFFICIENT_MISSING", OUTPUT_SCHEMA_CHECKS.COEFFICIENT_MISSING),
  checkOf("COEFFICIENT_UNDECLARED", OUTPUT_SCHEMA_CHECKS.COEFFICIENT_UNDECLARED),
  checkOf("COEFFICIENT_NOT_FINITE", OUTPUT_SCHEMA_CHECKS.COEFFICIENT_NOT_FINITE),
  checkOf("COEFFICIENT_NOT_LIST", OUTPUT_SCHEMA_CHECKS.COEFFICIENT_NOT_LIST),
  checkOf("COEFFICIENT_WRONG_LENGTH", OUTPUT_SCHEMA_CHECKS.COEFFICIENT_WRONG_LENGTH),
  checkOf("COEFFICIENT_NOT_INTEGER", OUTPUT_SCHEMA_CHECKS.COEFFICIENT_NOT_INTEGER),
  checkOf("COEFFICIENT_BELOW_MIN", OUTPUT_SCHEMA_CHECKS.COEFFICIENT_BELOW_MIN),
  checkOf("COEFFICIENT_ABOVE_MAX", OUTPUT_SCHEMA_CHECKS.COEFFICIENT_ABOVE_MAX),
]);

/** The values of an `OUTPUT_SCHEMA_FAILED` refusal: every check the blocks failed. */
export const zOutputSchemaFailedDetails = z.object({
  checks: z.array(zOutputSchemaCheck).min(1),
});

const zFitValue = z.number().nullable();
export const zFitBelowMinDetails = z.object({ value: zFitValue, min: z.number() });
export const zFitAboveMaxDetails = z.object({ value: zFitValue, max: z.number() });

/** A fit coefficient outside its range; an unbounded side is null. */
export const zFitCoefficientOutOfRangeDetails = z.object({
  coefficient: z.string(),
  value: zFitValue,
  min: z.number().nullable(),
  max: z.number().nullable(),
});
export const zFitTooFewPointsDetails = z.object({ points: z.number(), required: z.number() });

/** The fit script's checks, one code each. A value the fit could not compute is null. */
const FIT_CHECKS = {
  FIT_TOO_FEW_POINTS: zFitTooFewPointsDetails,
  FIT_NOT_FINITE: z.object({}),
  FIT_NEGATIVE: z.object({}),
  FIT_NO_SPAN: z.object({}),
  FIT_DEVICE_NOT_MONOTONIC: z.object({}),
  FIT_REFERENCE_NOT_MONOTONIC: z.object({}),
  FIT_COLLINEAR: z.object({}),
  FIT_ILL_CONDITIONED: zFitAboveMaxDetails,
  FIT_COEFFICIENT_OUT_OF_RANGE: zFitCoefficientOutOfRangeDetails,
  FIT_R2_BELOW_MIN: zFitBelowMinDetails,
  FIT_NRMSE_ABOVE_MAX: zFitAboveMaxDetails,
  FIT_RESIDUAL_ABOVE_MAX: zFitAboveMaxDetails,
  FIT_INTERCEPT_ABOVE_MAX: zFitAboveMaxDetails,
} satisfies Record<string, z.ZodObject>;

/** The values of a `CALIBRATION_SUPERSEDED` refusal: a later approval on the device replaced it. */
export const zCalibrationSupersededDetails = z.object({
  supersededAt: z.string().datetime(),
});

/**
 * Every reason code an app may turn into its own sentence, with the values that sentence needs.
 * This module and each code's schema depend on zod alone, so a client can load them without
 * the domain schemas.
 * An error with a listed code sends these values to the client in every environment, and only
 * the fields its schema declares.
 */
export const REASON_CODES = {
  UNIT_MISMATCH: zUnitMismatchDetails,
  OUTPUT_SCHEMA_FAILED: zOutputSchemaFailedDetails,
  ...OUTPUT_SCHEMA_CHECKS,
  ...FIT_CHECKS,
  CALIBRATION_SUPERSEDED: zCalibrationSupersededDetails,
} satisfies Record<string, z.ZodObject>;

export type ReasonCode = keyof typeof REASON_CODES;

export type ReasonCodeDetails<C extends ReasonCode> = z.infer<(typeof REASON_CODES)[C]>;

/**
 * The fit checks that carry the value they found. A fit that could not compute the value
 * sends null, and the check then reads as a sentence of its own rather than one with a gap.
 */
export const FIT_VALUE_CHECKS = [
  "FIT_ILL_CONDITIONED",
  "FIT_COEFFICIENT_OUT_OF_RANGE",
  "FIT_R2_BELOW_MIN",
  "FIT_NRMSE_ABOVE_MAX",
  "FIT_RESIDUAL_ABOVE_MAX",
  "FIT_INTERCEPT_ABOVE_MAX",
] satisfies ReasonCode[];

export type FitValueCheck = (typeof FIT_VALUE_CHECKS)[number];

export function isFitValueCheck(code: string): code is FitValueCheck {
  return FIT_VALUE_CHECKS.some((check) => check === code);
}

export function isReasonCode(code: string): code is ReasonCode {
  return Object.keys(REASON_CODES).includes(code);
}

export type OutputSchemaCheck = z.infer<typeof zOutputSchemaCheck>;

export const nameConflict = {
  CONFLICT: {
    message: "Check whether the name is taken. Choose a different name if needed.",
    data: z.object({ code: z.literal("REPOSITORY_DUPLICATE") }),
  },
};
