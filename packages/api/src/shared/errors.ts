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

/** The values of a `FAMILY_NEVER_CONNECTS` refusal: the device's family holds no broker credentials. */
export const zFamilyNeverConnectsDetails = z.object({
  deviceType: z.string(),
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

/**
 * Every reason code an app may turn into its own sentence, with the values that sentence needs.
 * This module and each code's schema depend on zod alone, so a client can load them without
 * the domain schemas.
 * An error with a listed code sends these values to the client in every environment, and only
 * the fields its schema declares.
 */
export const REASON_CODES = {
  UNIT_MISMATCH: zUnitMismatchDetails,
  FAMILY_NEVER_CONNECTS: zFamilyNeverConnectsDetails,
  DEVICE_HAS_CALIBRATION_RUNS: zDeviceHasCalibrationRunsDetails,
  SERIAL_IN_OTHER_ORGANIZATION: zSerialInOtherOrganizationDetails,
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
