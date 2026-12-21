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

/** The values of a `NO_FIRMWARE_FOR_FAMILY` refusal: JII publishes no firmware for the device's family. */
export const zNoFirmwareForFamilyDetails = z.object({
  family: z.string(),
});

/** A `FLASH_ALREADY_FINISHED` refusal needs no values: a flash reports its result once. */
export const zFlashAlreadyFinishedDetails = z.object({});

/**
 * Every reason code an app may turn into its own sentence, with the values that sentence needs.
 * This module and each code's schema depend on zod alone, so a client can load them without
 * the domain schemas.
 * An error with a listed code sends these values to the client in every environment, and only
 * the fields its schema declares.
 */
export const REASON_CODES = {
  UNIT_MISMATCH: zUnitMismatchDetails,
  NO_FIRMWARE_FOR_FAMILY: zNoFirmwareForFamilyDetails,
  FLASH_ALREADY_FINISHED: zFlashAlreadyFinishedDetails,
} satisfies Record<string, z.ZodObject>;

export const zReasonCode = z.object(REASON_CODES).keyof();

export type ReasonCode = keyof typeof REASON_CODES;

export type ReasonCodeDetails<C extends ReasonCode> = z.infer<(typeof REASON_CODES)[C]>;

export function isReasonCode(code: string): code is ReasonCode {
  return Object.keys(REASON_CODES).includes(code);
}
