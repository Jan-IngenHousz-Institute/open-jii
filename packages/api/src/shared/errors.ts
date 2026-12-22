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

/** The values of a `FAMILY_TAKES_NO_SETTINGS_IMAGE` refusal: the product a family is sold as. */
export const zFamilyTakesNoSettingsImageDetails = z.object({
  productName: z.string(),
});

/** The values of a `TIMEZONE_NOT_IN_FIRMWARE` refusal: the zone the unit's zone table lacks. */
export const zTimezoneNotInFirmwareDetails = z.object({
  timezone: z.string(),
});

/** A `DEVICE_NAME_MISSING` refusal carries no values. */
export const zDeviceNameMissingDetails = z.object({});

/** The values of a `DEVICE_NAME_UNFIT_FOR_UNIT` refusal: the longest name the unit keeps. */
export const zDeviceNameUnfitForUnitDetails = z.object({
  maxLength: z.number().int().positive(),
});

/** A `CANNOT_CONTRIBUTE_TO_EXPERIMENT` refusal names nothing, since the caller may not see the experiment. */
export const zCannotContributeToExperimentDetails = z.object({});

/** The values of an `EXPERIMENT_ARCHIVED` refusal, sent only to a caller who may contribute to it. */
export const zExperimentArchivedDetails = z.object({
  experimentName: z.string(),
});

/** A `DEVICE_SERVES_HIDDEN_EXPERIMENTS` refusal names none of the experiments the caller cannot see. */
export const zDeviceServesHiddenExperimentsDetails = z.object({});

/** A `DEVICE_RETIRED` refusal carries no values. */
export const zDeviceRetiredDetails = z.object({});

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
  FAMILY_TAKES_NO_SETTINGS_IMAGE: zFamilyTakesNoSettingsImageDetails,
  TIMEZONE_NOT_IN_FIRMWARE: zTimezoneNotInFirmwareDetails,
  DEVICE_NAME_MISSING: zDeviceNameMissingDetails,
  DEVICE_NAME_UNFIT_FOR_UNIT: zDeviceNameUnfitForUnitDetails,
  CANNOT_CONTRIBUTE_TO_EXPERIMENT: zCannotContributeToExperimentDetails,
  EXPERIMENT_ARCHIVED: zExperimentArchivedDetails,
  DEVICE_SERVES_HIDDEN_EXPERIMENTS: zDeviceServesHiddenExperimentsDetails,
  DEVICE_RETIRED: zDeviceRetiredDetails,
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
