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

/** The values of a `CALIBRATION_SUPERSEDED` refusal: when the last of its blocks in force was replaced. */
export const zCalibrationSupersededDetails = z.object({
  supersededAt: z.string().datetime(),
});

/**
 * A `TEST_RUN_NOT_APPROVABLE` refusal names no calibration: whoever manages the device may be
 * someone who cannot read the draft the run tried.
 */
export const zTestRunNotApprovableDetails = z.object({});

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
 * A transfer refusal's sentence needs no values: the caller already knows the resource and the
 * destination it asked about, and naming an organization could reach someone outside it.
 */
export const zTransferRefusalDetails = z.object({});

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

/** The values of a refusal of a whole release, by the version its manifest names. */
export const zReleaseVersionDetails = z.object({
  version: z.string(),
});

/** The values of a `RELEASE_CHIP_MISMATCH` refusal: the image is built for another chip. */
export const zReleaseChipMismatchDetails = z.object({
  version: z.string(),
  expected: z.string(),
  reported: z.string(),
});

/** The values of a `RELEASE_VERSION_MISMATCH` refusal: the image names itself another version. */
export const zReleaseVersionMismatchDetails = z.object({
  version: z.string(),
  reported: z.string(),
});

/** The values of a `RELEASE_STORAGE_MISMATCH` refusal: the measurement formats that do not meet. */
export const zReleaseStorageMismatchDetails = z.object({
  version: z.string(),
  releaseFormat: z.number().int(),
  releaseFallback: z.number().int(),
  unitFormat: z.number().int(),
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

/** The values of an `ALREADY_ON_RELEASE` skip: the unit already reported the picked release. */
export const zAlreadyOnReleaseDetails = z.object({
  version: z.string(),
});

/** The values of a `RELEASE_OLDER_THAN_UNIT` skip: the picked release is older than the unit's. */
export const zReleaseOlderThanUnitDetails = z.object({
  version: z.string(),
  running: z.string(),
});

/** The values of a `NO_RELEASE_PICKED` skip: no release was picked for the device's family. */
export const zNoReleasePickedDetails = z.object({
  productName: z.string(),
});

/** The values of a `RELEASES_NOT_READ` skip: the family's releases could not be read. */
export const zReleasesNotReadDetails = z.object({
  productName: z.string(),
});

/**
 * The values of a `UNIT_NOT_COMPARABLE` refusal: the device is registered under a serial that is not
 * an address, so nothing a unit reports can show that it is this device.
 */
export const zUnitNotComparableDetails = z.object({
  deviceSerial: z.string(),
});

/**
 * The values of a `UNIT_SWAPPED` refusal: the address of the unit a flash began with, and that of
 * the one that answered later.
 */
export const zUnitSwappedDetails = z.object({
  expectedSerial: z.string(),
  reportedSerial: z.string(),
});

/**
 * The values of a `UNIT_IS_OTHER_DEVICE` refusal: the unit's address, spelled as the other device is
 * registered, which a search of the devices finds. That device is not named, because whoever reads
 * the flash's record may not be allowed to see it.
 */
export const zUnitIsOtherDeviceDetails = z.object({
  reportedSerial: z.string(),
});

/**
 * The values of a `UNIT_LOOKUP_FAILED` refusal: the platform did not say whose address the unit has,
 * and the device's own serial is not one.
 */
export const zUnitLookupFailedDetails = z.object({
  deviceSerial: z.string(),
  reportedSerial: z.string(),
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

/** The values of a `THING_NAME_MISMATCH` failure: the device's thing name and the unit's. */
export const zThingNameMismatchDetails = z.object({
  expected: z.string(),
  reported: z.string(),
});

/** The values of a `BENCH_REFERENCE` refusal: the device is marked as a unit the lab calibrates others against. */
export const zBenchReferenceDetails = z.object({
  deviceSerial: z.string(),
});

/** The values of a `UNIT_NAME_MISMATCH`: the unit read back another name than the one written. */
export const zUnitNameMismatchDetails = z.object({
  registeredName: z.string(),
  unitName: z.string(),
});

/**
 * The values of a `UNIT_WRITE_UNFINISHED` refusal: the refused release's version, and the tag of
 * the release whose write onto the unit failed part way.
 */
export const zUnitWriteUnfinishedDetails = z.object({
  version: z.string(),
  unfinished: z.string(),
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
 * The values of a `RIG_INSTRUMENT_MISMATCH` refusal: the run recorded another instrument, or
 * another revision of a declared one, than its calibration names for the role.
 */
export const zRigInstrumentMismatchDetails = z.object({
  role: z.string(),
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
  TEST_RUN_NOT_APPROVABLE: zTestRunNotApprovableDetails,
  FIRMWARE_OUT_OF_RANGE: zFirmwareOutOfRangeDetails,
  FIRMWARE_NOT_REPORTED: zFirmwareNotReportedDetails,
  CALIBRATION_NOT_RELEASED: zCalibrationNotReleasedDetails,
  FAMILY_NEVER_CONNECTS: zFamilyNeverConnectsDetails,
  DEVICE_HAS_CALIBRATION_RUNS: zDeviceHasCalibrationRunsDetails,
  SERIAL_IN_OTHER_ORGANIZATION: zSerialInOtherOrganizationDetails,
  SERIAL_ALREADY_REGISTERED: zSerialAlreadyRegisteredDetails,
  DEVICE_NOT_MANAGED: zDeviceNotManagedDetails,
  TRANSFER_DISABLED: zTransferRefusalDetails,
  TRANSFER_NOT_FOUND: zTransferRefusalDetails,
  TRANSFER_NOT_MANAGER: zTransferRefusalDetails,
  TRANSFER_PHONE_DEVICE: zTransferRefusalDetails,
  TRANSFER_SAME_ORGANIZATION: zTransferRefusalDetails,
  TRANSFER_NOT_SOURCE_ADMIN: zTransferRefusalDetails,
  TRANSFER_NOT_TARGET_MEMBER: zTransferRefusalDetails,
  NO_FIRMWARE_FOR_FAMILY: zNoFirmwareForFamilyDetails,
  FLASH_ALREADY_FINISHED: zFlashAlreadyFinishedDetails,
  RELEASE_DOWNLOAD_FAILED: zReleaseFileDetails,
  IMAGE_DIGEST_MISMATCH: zReleaseFileDetails,
  RELEASE_LAYOUT_REFUSED: zNoDetails,
  RELEASE_IMAGE_DAMAGED: zReleaseVersionDetails,
  RELEASE_NOT_SIGNED: zReleaseVersionDetails,
  RELEASE_SIGNATURE_INVALID: zReleaseVersionDetails,
  RELEASE_SIGNED_BY_OTHER_KEY: zReleaseVersionDetails,
  RELEASE_CHIP_MISMATCH: zReleaseChipMismatchDetails,
  RELEASE_VERSION_MISMATCH: zReleaseVersionMismatchDetails,
  RELEASE_STORAGE_UNDECLARED: zReleaseVersionDetails,
  RELEASE_STORAGE_MISMATCH: zReleaseStorageMismatchDetails,
  UNIT_STORAGE_UNKNOWN: zReleaseVersionDetails,
  UNIT_WRITE_UNFINISHED: zUnitWriteUnfinishedDetails,
  BOOTLOADER_NO_ANSWER: zNoDetails,
  WRONG_CHIP: zWrongChipDetails,
  PARTITION_TABLE_MISMATCH: zNoDetails,
  FLASH_WRITE_FAILED: zNoDetails,
  FLASH_VERIFY_MISMATCH: zReleaseFileDetails,
  RESTART_TIMEOUT: zRestartTimeoutDetails,
  RESTART_VERSION_MISMATCH: zRestartVersionMismatchDetails,
  ALREADY_ON_RELEASE: zAlreadyOnReleaseDetails,
  RELEASE_OLDER_THAN_UNIT: zReleaseOlderThanUnitDetails,
  NO_RELEASE_PICKED: zNoReleasePickedDetails,
  RELEASES_NOT_READ: zReleasesNotReadDetails,
  UNIT_NOT_CONNECTED: zNoDetails,
  UNIT_SILENT: zNoDetails,
  UNIT_NOT_COMPARABLE: zUnitNotComparableDetails,
  UNIT_SWAPPED: zUnitSwappedDetails,
  UNIT_IS_OTHER_DEVICE: zUnitIsOtherDeviceDetails,
  UNIT_LOOKUP_FAILED: zUnitLookupFailedDetails,
  FLASH_NOT_RECORDED: zNoDetails,
  FLASH_RESULT_NOT_RECORDED: zNoDetails,
  FAMILY_TAKES_NO_SETTINGS_IMAGE: zFamilyTakesNoSettingsImageDetails,
  TIMEZONE_NOT_IN_FIRMWARE: zTimezoneNotInFirmwareDetails,
  DEVICE_NAME_MISSING: zDeviceNameMissingDetails,
  DEVICE_NAME_UNFIT_FOR_UNIT: zDeviceNameUnfitForUnitDetails,
  CANNOT_CONTRIBUTE_TO_EXPERIMENT: zCannotContributeToExperimentDetails,
  EXPERIMENT_ARCHIVED: zExperimentArchivedDetails,
  DEVICE_SERVES_HIDDEN_EXPERIMENTS: zDeviceServesHiddenExperimentsDetails,
  DEVICE_RETIRED: zDeviceRetiredDetails,
  THING_NAME_MISMATCH: zThingNameMismatchDetails,
  THING_NAME_UNREADABLE: zNoDetails,
  CREDENTIALS_WRITE_ALREADY_FINISHED: zNoDetails,
  CREDENTIALS_REPLACED: zNoDetails,
  SETTINGS_IMAGE_NOT_BUILT: zNoDetails,
  RELEASE_UNREADABLE: zNoDetails,
  RECORD_REFUSED: zNoDetails,
  SETTINGS_IMAGE_NOT_ISSUED: zNoDetails,
  SETTINGS_IMAGE_NOT_RECEIVED: zNoDetails,
  UNIT_NAMES_NO_FIRMWARE: zNoDetails,
  BENCH_REFERENCE: zBenchReferenceDetails,
  UNIT_NAME_MISMATCH: zUnitNameMismatchDetails,
  NO_OPEN_DRAFT: zNoOpenDraftDetails,
  DRAFT_OUT_OF_RANGE: zDraftOutOfRangeDetails,
  RIG_INSTRUMENT_MISMATCH: zRigInstrumentMismatchDetails,
} satisfies Record<string, z.ZodObject>;

/**
 * A refusal a successful response carries as data, such as one row of a batch. A client reads
 * it as it reads an error's code and values: `isReasonCode`, then the code's schema.
 */
export const zReasonRefusal = z.object({
  code: z.string(),
  details: z.record(z.string(), z.unknown()),
});

export const zReasonCode = z.object(REASON_CODES).keyof();

export type ReasonCode = keyof typeof REASON_CODES;

export type ReasonCodeDetails<C extends ReasonCode> = z.infer<(typeof REASON_CODES)[C]>;

export type ReasonRefusal = z.infer<typeof zReasonRefusal>;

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
