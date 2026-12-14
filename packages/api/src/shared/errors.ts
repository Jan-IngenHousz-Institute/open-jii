import { z } from "zod";

import { zUnitMismatchDetails } from "../domains/iot/calibration/iot-calibration.schema.ts";

export const zErrorResponse = z.object({
  message: z.string(),
});

export type ErrorResponse = z.infer<typeof zErrorResponse>;

/**
 * Every reason code an app may turn into its own sentence, with the values that sentence needs.
 * An error with a listed code sends these values to the client in every environment, and only
 * the fields its schema declares.
 */
export const REASON_CODES = {
  UNIT_MISMATCH: zUnitMismatchDetails,
} satisfies Record<string, z.ZodObject>;

export type ReasonCode = keyof typeof REASON_CODES;

export type ReasonCodeDetails<C extends ReasonCode> = z.infer<(typeof REASON_CODES)[C]>;

export function isReasonCode(code: string): code is ReasonCode {
  return Object.keys(REASON_CODES).includes(code);
}
