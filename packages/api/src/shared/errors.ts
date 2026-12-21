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

/** The values of a refusal or failure that names one image of a release. */
export const zReleaseFileDetails = z.object({
  file: z.string(),
});

/** The values of a `WRONG_CHIP` refusal: the chip the bootloader reported is not the family's. */
export const zWrongChipDetails = z.object({
  expected: z.string(),
  reported: z.string(),
});

/** A refusal or failure whose sentence needs no values. */
export const zNoDetails = z.object({});

/** The values of a `RESTART_TIMEOUT` failure: how long the restarted unit had to report. */
export const zRestartTimeoutDetails = z.object({
  seconds: z.number().int(),
});

/** The values of a `RESTART_VERSION_MISMATCH` failure: the manifest's version and the unit's. */
export const zRestartVersionMismatchDetails = z.object({
  expected: z.string(),
  reported: z.string(),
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
  NO_FIRMWARE_FOR_FAMILY: zNoFirmwareForFamilyDetails,
  FLASH_ALREADY_FINISHED: zFlashAlreadyFinishedDetails,
  RELEASE_DOWNLOAD_FAILED: zReleaseFileDetails,
  IMAGE_DIGEST_MISMATCH: zReleaseFileDetails,
  RELEASE_LAYOUT_REFUSED: zNoDetails,
  BOOTLOADER_NO_ANSWER: zNoDetails,
  WRONG_CHIP: zWrongChipDetails,
  PARTITION_TABLE_MISMATCH: zNoDetails,
  FLASH_WRITE_FAILED: zNoDetails,
  FLASH_VERIFY_MISMATCH: zReleaseFileDetails,
  RESTART_TIMEOUT: zRestartTimeoutDetails,
  RESTART_VERSION_MISMATCH: zRestartVersionMismatchDetails,
} satisfies Record<string, z.ZodObject>;

export const zReasonCode = z.object(REASON_CODES).keyof();

export type ReasonCode = keyof typeof REASON_CODES;

export type ReasonCodeDetails<C extends ReasonCode> = z.infer<(typeof REASON_CODES)[C]>;

export function isReasonCode(code: string): code is ReasonCode {
  return Object.keys(REASON_CODES).includes(code);
}
