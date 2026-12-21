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

/** The values of a `TEST_RUN_NOT_APPROVABLE` refusal: the run tried a draft, which nothing may rely on. */
export const zTestRunNotApprovableDetails = z.object({
  definitionName: z.string(),
});

/** The firmware one released version of a calibration applies to; a null end is open. */
export const zReleasedFirmwareRange = z.object({
  version: z.number().int().positive(),
  minFirmwareVersion: z.string().nullable(),
  maxFirmwareVersion: z.string().nullable(),
});

/**
 * The values of a `FIRMWARE_OUT_OF_RANGE` refusal: the firmware the unit reported, and the range
 * each released version of the calibration applies to.
 */
export const zFirmwareOutOfRangeDetails = z.object({
  firmwareVersion: z.string(),
  ranges: z.array(zReleasedFirmwareRange),
});

/** The values of a `CALIBRATION_NOT_RELEASED` refusal: the calibration has no released version to run. */
export const zCalibrationNotReleasedDetails = z.object({
  definitionName: z.string(),
});

/** The values of a `FAMILY_NEVER_CONNECTS` refusal: the product a family is sold as, which holds no broker credentials. */
export const zFamilyNeverConnectsDetails = z.object({
  productName: z.string(),
});

/** The values of a `DEVICE_HAS_CALIBRATION_RUNS` refusal: deleting the device would delete its runs. */
export const zDeviceHasCalibrationRunsDetails = z.object({
  runCount: z.number().int().positive(),
});

/** The values of a `SERIAL_IN_OTHER_ORGANIZATION` refusal. They name no person and no organization. */
export const zSerialInOtherOrganizationDetails = z.object({
  serialNumber: z.string(),
});

/** The values of a `SERIAL_ALREADY_REGISTERED` refusal: the organization asked for already holds the serial. */
export const zSerialAlreadyRegisteredDetails = z.object({
  serialNumber: z.string(),
});

/** The values of a `DEVICE_NOT_MANAGED` refusal: none, since its sentence names no device. */
export const zDeviceNotManagedDetails = z.object({});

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
  TEST_RUN_NOT_APPROVABLE: zTestRunNotApprovableDetails,
  FIRMWARE_OUT_OF_RANGE: zFirmwareOutOfRangeDetails,
  CALIBRATION_NOT_RELEASED: zCalibrationNotReleasedDetails,
  FAMILY_NEVER_CONNECTS: zFamilyNeverConnectsDetails,
  DEVICE_HAS_CALIBRATION_RUNS: zDeviceHasCalibrationRunsDetails,
  SERIAL_IN_OTHER_ORGANIZATION: zSerialInOtherOrganizationDetails,
  SERIAL_ALREADY_REGISTERED: zSerialAlreadyRegisteredDetails,
  DEVICE_NOT_MANAGED: zDeviceNotManagedDetails,
} satisfies Record<string, z.ZodObject>;

/**
 * A refusal a successful response carries as data, such as one row of a batch. A client reads
 * it as it reads an error's code and values: `isReasonCode`, then the code's schema.
 */
export const zReasonRefusal = z.object({
  code: z.string(),
  details: z.record(z.string(), z.unknown()),
});

export type ReasonCode = keyof typeof REASON_CODES;

export type ReasonCodeDetails<C extends ReasonCode> = z.infer<(typeof REASON_CODES)[C]>;

export type ReasonRefusal = z.infer<typeof zReasonRefusal>;

export function isReasonCode(code: string): code is ReasonCode {
  return Object.keys(REASON_CODES).includes(code);
}
