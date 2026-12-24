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

/** The values of an `ALREADY_ON_RELEASE` skip: the unit already reported the picked release. */
export const zAlreadyOnReleaseDetails = z.object({
  version: z.string(),
});

/**
 * The values of a `UNIT_WRITE_UNFINISHED` refusal: the refused release's version, and the tag of
 * the release whose write onto the unit failed part way.
 */
export const zUnitWriteUnfinishedDetails = z.object({
  version: z.string(),
  unfinished: z.string(),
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
  SETTINGS_IMAGE_NOT_BUILT: zNoDetails,
  RELEASE_UNREADABLE: zNoDetails,
  RECORD_REFUSED: zNoDetails,
  SETTINGS_IMAGE_NOT_ISSUED: zNoDetails,
  UNIT_NAMES_NO_FIRMWARE: zNoDetails,
} satisfies Record<string, z.ZodObject>;

export const zReasonCode = z.object(REASON_CODES).keyof();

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
