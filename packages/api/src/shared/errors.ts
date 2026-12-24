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

/** The values of a `TEST_RUN_NOT_APPROVABLE` refusal: the run tried a draft, which nothing may rely on. */
export const zTestRunNotApprovableDetails = z.object({
  definitionName: z.string(),
});

/** The firmware a calibration applies to; a null end is open. */
const zFirmwareBounds = z.object({
  minFirmwareVersion: z.string().nullable(),
  maxFirmwareVersion: z.string().nullable(),
});

/** The firmware one released version of a calibration applies to. */
export const zReleasedFirmwareRange = zFirmwareBounds.extend({
  version: z.number().int().positive(),
});

/**
 * The values of a `FIRMWARE_OUT_OF_RANGE` refusal: the firmware the unit reported, and the range
 * each released version of the calibration applies to.
 */
export const zFirmwareOutOfRangeDetails = z.object({
  firmwareVersion: z.string(),
  ranges: z.array(zReleasedFirmwareRange),
});

/**
 * The values of a `FIRMWARE_NOT_REPORTED` refusal: the unit reported no firmware, and the range
 * each released version of the calibration applies to.
 */
export const zFirmwareNotReportedDetails = z.object({
  ranges: z.array(zReleasedFirmwareRange),
});

/** The values of a `CALIBRATION_NOT_RELEASED` refusal: the calibration has no released version to run. */
export const zCalibrationNotReleasedDetails = z.object({
  definitionName: z.string(),
});

/** The values of a `NO_OPEN_DRAFT` refusal: a test run was sent for a calibration whose draft is released. */
export const zNoOpenDraftDetails = z.object({
  definitionName: z.string(),
});

/**
 * The values of a `DRAFT_OUT_OF_RANGE` refusal: a test run was sent for a unit outside the
 * draft's own range. A unit that reports no firmware is outside any range that has an end.
 */
export const zDraftOutOfRangeDetails = z.object({
  definitionName: z.string(),
  range: zFirmwareBounds,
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
  TEST_RUN_NOT_APPROVABLE: zTestRunNotApprovableDetails,
  FIRMWARE_OUT_OF_RANGE: zFirmwareOutOfRangeDetails,
  FIRMWARE_NOT_REPORTED: zFirmwareNotReportedDetails,
  CALIBRATION_NOT_RELEASED: zCalibrationNotReleasedDetails,
  NO_OPEN_DRAFT: zNoOpenDraftDetails,
  DRAFT_OUT_OF_RANGE: zDraftOutOfRangeDetails,
} satisfies Record<string, z.ZodObject>;

export type ReasonCode = keyof typeof REASON_CODES;

export type ReasonCodeDetails<C extends ReasonCode> = z.infer<(typeof REASON_CODES)[C]>;

export function isReasonCode(code: string): code is ReasonCode {
  return Object.keys(REASON_CODES).includes(code);
}
