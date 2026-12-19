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
  CALIBRATION_SUPERSEDED: zCalibrationSupersededDetails,
} satisfies Record<string, z.ZodObject>;

export type ReasonCode = keyof typeof REASON_CODES;

export type ReasonCodeDetails<C extends ReasonCode> = z.infer<(typeof REASON_CODES)[C]>;

export function isReasonCode(code: string): code is ReasonCode {
  return Object.keys(REASON_CODES).includes(code);
}
