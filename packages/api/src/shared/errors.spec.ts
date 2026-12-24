import { describe, expect, it } from "vitest";

import {
  REASON_CODES,
  isReasonCode,
  zAlreadyOnReleaseDetails,
  zCalibrationNotReleasedDetails,
  zCalibrationSupersededDetails,
  zCannotContributeToExperimentDetails,
  zDeviceHasCalibrationRunsDetails,
  zDeviceNameMissingDetails,
  zDeviceNameUnfitForUnitDetails,
  zDeviceNotManagedDetails,
  zDeviceRetiredDetails,
  zDeviceServesHiddenExperimentsDetails,
  zExperimentArchivedDetails,
  zFamilyNeverConnectsDetails,
  zFamilyTakesNoSettingsImageDetails,
  zFirmwareOutOfRangeDetails,
  zFlashAlreadyFinishedDetails,
  zNoDetails,
  zNoFirmwareForFamilyDetails,
  zNoReleasePickedDetails,
  zReasonCode,
  zReasonRefusal,
  zReleaseChipMismatchDetails,
  zReleaseFileDetails,
  zReleaseOlderThanUnitDetails,
  zReleaseStorageMismatchDetails,
  zReleaseVersionDetails,
  zReleaseVersionMismatchDetails,
  zReleasesNotReadDetails,
  zRestartTimeoutDetails,
  zRestartVersionMismatchDetails,
  zSerialInOtherOrganizationDetails,
  zSerialAlreadyRegisteredDetails,
  zTestRunNotApprovableDetails,
  zThingNameMismatchDetails,
  zTimezoneNotInFirmwareDetails,
  zUnitMismatchDetails,
  zUnitWriteUnfinishedDetails,
  zWrongChipDetails,
} from "./errors.ts";

describe("REASON_CODES", () => {
  it("lists every code with its values schema", () => {
    expect(Object.keys(REASON_CODES)).toEqual([
      "UNIT_MISMATCH",
      "CALIBRATION_SUPERSEDED",
      "TEST_RUN_NOT_APPROVABLE",
      "FIRMWARE_OUT_OF_RANGE",
      "CALIBRATION_NOT_RELEASED",
      "FAMILY_NEVER_CONNECTS",
      "DEVICE_HAS_CALIBRATION_RUNS",
      "SERIAL_IN_OTHER_ORGANIZATION",
      "SERIAL_ALREADY_REGISTERED",
      "DEVICE_NOT_MANAGED",
      "NO_FIRMWARE_FOR_FAMILY",
      "FLASH_ALREADY_FINISHED",
      "RELEASE_DOWNLOAD_FAILED",
      "IMAGE_DIGEST_MISMATCH",
      "RELEASE_LAYOUT_REFUSED",
      "RELEASE_IMAGE_DAMAGED",
      "RELEASE_NOT_SIGNED",
      "RELEASE_SIGNATURE_INVALID",
      "RELEASE_SIGNED_BY_OTHER_KEY",
      "RELEASE_CHIP_MISMATCH",
      "RELEASE_VERSION_MISMATCH",
      "RELEASE_STORAGE_UNDECLARED",
      "RELEASE_STORAGE_MISMATCH",
      "UNIT_STORAGE_UNKNOWN",
      "UNIT_WRITE_UNFINISHED",
      "BOOTLOADER_NO_ANSWER",
      "WRONG_CHIP",
      "PARTITION_TABLE_MISMATCH",
      "FLASH_WRITE_FAILED",
      "FLASH_VERIFY_MISMATCH",
      "RESTART_TIMEOUT",
      "RESTART_VERSION_MISMATCH",
      "ALREADY_ON_RELEASE",
      "RELEASE_OLDER_THAN_UNIT",
      "NO_RELEASE_PICKED",
      "RELEASES_NOT_READ",
      "UNIT_NOT_CONNECTED",
      "FLASH_NOT_RECORDED",
      "FLASH_RESULT_NOT_RECORDED",
      "FAMILY_TAKES_NO_SETTINGS_IMAGE",
      "TIMEZONE_NOT_IN_FIRMWARE",
      "DEVICE_NAME_MISSING",
      "DEVICE_NAME_UNFIT_FOR_UNIT",
      "CANNOT_CONTRIBUTE_TO_EXPERIMENT",
      "EXPERIMENT_ARCHIVED",
      "DEVICE_SERVES_HIDDEN_EXPERIMENTS",
      "DEVICE_RETIRED",
      "THING_NAME_MISMATCH",
      "THING_NAME_UNREADABLE",
      "CREDENTIALS_WRITE_ALREADY_FINISHED",
      "SETTINGS_IMAGE_NOT_BUILT",
      "RELEASE_UNREADABLE",
      "RECORD_REFUSED",
      "SETTINGS_IMAGE_NOT_ISSUED",
      "UNIT_NAMES_NO_FIRMWARE",
    ]);
    expect(REASON_CODES.UNIT_MISMATCH).toBe(zUnitMismatchDetails);
    expect(REASON_CODES.NO_FIRMWARE_FOR_FAMILY).toBe(zNoFirmwareForFamilyDetails);
    expect(REASON_CODES.FLASH_ALREADY_FINISHED).toBe(zFlashAlreadyFinishedDetails);
    expect(REASON_CODES.IMAGE_DIGEST_MISMATCH).toBe(zReleaseFileDetails);
    expect(REASON_CODES.RELEASE_NOT_SIGNED).toBe(zReleaseVersionDetails);
    expect(REASON_CODES.RELEASE_CHIP_MISMATCH).toBe(zReleaseChipMismatchDetails);
    expect(REASON_CODES.RELEASE_VERSION_MISMATCH).toBe(zReleaseVersionMismatchDetails);
    expect(REASON_CODES.RELEASE_STORAGE_MISMATCH).toBe(zReleaseStorageMismatchDetails);
    expect(REASON_CODES.UNIT_WRITE_UNFINISHED).toBe(zUnitWriteUnfinishedDetails);
    expect(REASON_CODES.WRONG_CHIP).toBe(zWrongChipDetails);
    expect(REASON_CODES.PARTITION_TABLE_MISMATCH).toBe(zNoDetails);
    expect(REASON_CODES.RESTART_TIMEOUT).toBe(zRestartTimeoutDetails);
    expect(REASON_CODES.RESTART_VERSION_MISMATCH).toBe(zRestartVersionMismatchDetails);
    expect(REASON_CODES.ALREADY_ON_RELEASE).toBe(zAlreadyOnReleaseDetails);
    expect(REASON_CODES.RELEASE_OLDER_THAN_UNIT).toBe(zReleaseOlderThanUnitDetails);
    expect(REASON_CODES.NO_RELEASE_PICKED).toBe(zNoReleasePickedDetails);
    expect(REASON_CODES.RELEASES_NOT_READ).toBe(zReleasesNotReadDetails);
    expect(REASON_CODES.UNIT_NOT_CONNECTED).toBe(zNoDetails);
    expect(REASON_CODES.FLASH_NOT_RECORDED).toBe(zNoDetails);
  });

  it("lists CALIBRATION_SUPERSEDED with its values schema", () => {
    expect(REASON_CODES.CALIBRATION_SUPERSEDED).toBe(zCalibrationSupersededDetails);
  });

  it("lists TEST_RUN_NOT_APPROVABLE with its values schema", () => {
    expect(REASON_CODES.TEST_RUN_NOT_APPROVABLE).toBe(zTestRunNotApprovableDetails);
  });

  it("lists FIRMWARE_OUT_OF_RANGE with its values schema", () => {
    expect(REASON_CODES.FIRMWARE_OUT_OF_RANGE).toBe(zFirmwareOutOfRangeDetails);
  });

  it("lists CALIBRATION_NOT_RELEASED with its values schema", () => {
    expect(REASON_CODES.CALIBRATION_NOT_RELEASED).toBe(zCalibrationNotReleasedDetails);
  });

  it("lists FAMILY_NEVER_CONNECTS with its values schema", () => {
    expect(REASON_CODES.FAMILY_NEVER_CONNECTS).toBe(zFamilyNeverConnectsDetails);
  });

  it("lists DEVICE_HAS_CALIBRATION_RUNS with its values schema", () => {
    expect(REASON_CODES.DEVICE_HAS_CALIBRATION_RUNS).toBe(zDeviceHasCalibrationRunsDetails);
  });

  it("lists SERIAL_IN_OTHER_ORGANIZATION with its values schema", () => {
    expect(REASON_CODES.SERIAL_IN_OTHER_ORGANIZATION).toBe(zSerialInOtherOrganizationDetails);
  });

  it("lists SERIAL_ALREADY_REGISTERED with its values schema", () => {
    expect(REASON_CODES.SERIAL_ALREADY_REGISTERED).toBe(zSerialAlreadyRegisteredDetails);
  });

  it("lists DEVICE_NOT_MANAGED with its values schema", () => {
    expect(REASON_CODES.DEVICE_NOT_MANAGED).toBe(zDeviceNotManagedDetails);
  });

  it("lists the settings image refusals with their values schemas", () => {
    expect(REASON_CODES.FAMILY_TAKES_NO_SETTINGS_IMAGE).toBe(zFamilyTakesNoSettingsImageDetails);
    expect(REASON_CODES.TIMEZONE_NOT_IN_FIRMWARE).toBe(zTimezoneNotInFirmwareDetails);
    expect(REASON_CODES.DEVICE_NAME_MISSING).toBe(zDeviceNameMissingDetails);
    expect(REASON_CODES.DEVICE_NAME_UNFIT_FOR_UNIT).toBe(zDeviceNameUnfitForUnitDetails);
    expect(REASON_CODES.DEVICE_RETIRED).toBe(zDeviceRetiredDetails);
  });

  it("lists the bench credentials failures with their values schemas", () => {
    expect(REASON_CODES.THING_NAME_MISMATCH).toBe(zThingNameMismatchDetails);
    expect(REASON_CODES.THING_NAME_UNREADABLE).toBe(zNoDetails);
    expect(REASON_CODES.CREDENTIALS_WRITE_ALREADY_FINISHED).toBe(zNoDetails);
    expect(REASON_CODES.SETTINGS_IMAGE_NOT_BUILT).toBe(zNoDetails);
    expect(REASON_CODES.RELEASE_UNREADABLE).toBe(zNoDetails);
    expect(REASON_CODES.RECORD_REFUSED).toBe(zNoDetails);
  });

  it("lists the group credentials outcomes without values", () => {
    expect(REASON_CODES.SETTINGS_IMAGE_NOT_ISSUED).toBe(zNoDetails);
    expect(REASON_CODES.UNIT_NAMES_NO_FIRMWARE).toBe(zNoDetails);
  });

  it("lists the onboarding refusals with their values schemas", () => {
    expect(REASON_CODES.CANNOT_CONTRIBUTE_TO_EXPERIMENT).toBe(zCannotContributeToExperimentDetails);
    expect(REASON_CODES.EXPERIMENT_ARCHIVED).toBe(zExperimentArchivedDetails);
    expect(REASON_CODES.DEVICE_SERVES_HIDDEN_EXPERIMENTS).toBe(
      zDeviceServesHiddenExperimentsDetails,
    );
  });
});

describe("zReasonCode", () => {
  it("accepts exactly the listed codes", () => {
    expect(zReasonCode.options).toEqual(Object.keys(REASON_CODES));
    expect(zReasonCode.safeParse("BAD_REQUEST").success).toBe(false);
  });
});

describe("zCalibrationSupersededDetails", () => {
  it("keeps the time the calibration was superseded and drops any other field", () => {
    const result = zCalibrationSupersededDetails.safeParse({
      supersededAt: "2026-09-02T08:00:00.000Z",
      calibrationId: "c-1",
    });

    expect(result.success && result.data).toEqual({ supersededAt: "2026-09-02T08:00:00.000Z" });
  });

  it("refuses values without a time", () => {
    expect(zCalibrationSupersededDetails.safeParse({ supersededAt: "yesterday" }).success).toBe(
      false,
    );
  });
});

describe("zFirmwareOutOfRangeDetails", () => {
  it("keeps the reported firmware and each released range, and drops any other field", () => {
    const ranges = [
      { version: 2, minFirmwareVersion: "1.06", maxFirmwareVersion: null },
      { version: 1, minFirmwareVersion: null, maxFirmwareVersion: "1.05" },
    ];

    const result = zFirmwareOutOfRangeDetails.safeParse({
      firmwareVersion: "0.9",
      ranges: ranges.map((range) => ({ ...range, script: "submit({})" })),
      definitionId: "d-1",
    });

    expect(result.success && result.data).toEqual({ firmwareVersion: "0.9", ranges });
  });

  it("refuses values without the reported firmware", () => {
    expect(zFirmwareOutOfRangeDetails.safeParse({ ranges: [] }).success).toBe(false);
  });
});

describe("zTestRunNotApprovableDetails", () => {
  it("keeps the calibration's name and drops any other field", () => {
    const result = zTestRunNotApprovableDetails.safeParse({
      definitionName: "MiniPAR PAR calibration",
      runId: "r-1",
    });

    expect(result.success && result.data).toEqual({ definitionName: "MiniPAR PAR calibration" });
  });
});

describe("zThingNameMismatchDetails", () => {
  it("keeps both thing names and drops any other field", () => {
    expect(
      zThingNameMismatchDetails.parse({ expected: "ambyte_A", reported: "ambyte_B", mac: "x" }),
    ).toEqual({ expected: "ambyte_A", reported: "ambyte_B" });
  });
});

describe("zCannotContributeToExperimentDetails", () => {
  it("drops the experiment's name, which the caller may not see", () => {
    expect(zCannotContributeToExperimentDetails.parse({ experimentName: "Private trial" })).toEqual(
      {},
    );
  });
});

describe("zDeviceServesHiddenExperimentsDetails", () => {
  it("drops the hidden experiments' ids", () => {
    expect(zDeviceServesHiddenExperimentsDetails.parse({ experimentIds: ["e-1"] })).toEqual({});
  });
});

describe("zTimezoneNotInFirmwareDetails", () => {
  it("keeps the refused zone and drops any other field", () => {
    expect(
      zTimezoneNotInFirmwareDetails.parse({ timezone: "Mars/Olympus_Mons", deviceId: "d-1" }),
    ).toEqual({ timezone: "Mars/Olympus_Mons" });
  });
});

describe("zFamilyNeverConnectsDetails", () => {
  it("keeps the product name and drops any other field", () => {
    const values = { productName: "MiniPAR", deviceId: "d-1" };

    expect(zFamilyNeverConnectsDetails.parse(values)).toEqual({ productName: "MiniPAR" });
  });
});

describe("zDeviceHasCalibrationRunsDetails", () => {
  it("refuses a run count of zero", () => {
    expect(zDeviceHasCalibrationRunsDetails.safeParse({ runCount: 0 }).success).toBe(false);
  });
});

describe("zSerialInOtherOrganizationDetails", () => {
  it("drops any field that would name the owner", () => {
    const result = zSerialInOtherOrganizationDetails.parse({
      serialNumber: "A4:CF:12:AA:93:B0",
      organizationId: "o-1",
    });

    expect(result).toEqual({ serialNumber: "A4:CF:12:AA:93:B0" });
  });
});

describe("zReasonRefusal", () => {
  it("carries a code and its values as data", () => {
    const refusal = { code: "FAMILY_NEVER_CONNECTS", details: { productName: "Ambit" } };

    expect(zReasonRefusal.parse(refusal)).toEqual(refusal);
  });
});

describe("zUnitMismatchDetails", () => {
  it("keeps both serials and drops any other field", () => {
    const result = zUnitMismatchDetails.safeParse({
      deviceSerial: "A4:CF:12:AA:93:B0",
      reportedSerial: "a4cf12aa93b1",
      userId: "u-1",
    });

    expect(result.success && result.data).toEqual({
      deviceSerial: "A4:CF:12:AA:93:B0",
      reportedSerial: "a4cf12aa93b1",
    });
  });

  it("refuses values without the reported serial", () => {
    expect(zUnitMismatchDetails.safeParse({ deviceSerial: "A4:CF:12:AA:93:B0" }).success).toBe(
      false,
    );
  });
});

describe("isReasonCode", () => {
  it("accepts a listed code", () => {
    expect(isReasonCode("UNIT_MISMATCH")).toBe(true);
    expect(isReasonCode("TEST_RUN_NOT_APPROVABLE")).toBe(true);
    expect(isReasonCode("FIRMWARE_OUT_OF_RANGE")).toBe(true);
    expect(isReasonCode("CALIBRATION_NOT_RELEASED")).toBe(true);
  });

  it("refuses an unlisted code and a name every object inherits", () => {
    expect(isReasonCode("BAD_REQUEST")).toBe(false);
    expect(isReasonCode("toString")).toBe(false);
  });
});
