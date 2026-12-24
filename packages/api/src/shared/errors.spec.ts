import { describe, expect, it } from "vitest";

import {
  REASON_CODES,
  isFitValueCheck,
  isReasonCode,
  zAlreadyOnReleaseDetails,
  zBenchReferenceDetails,
  zCalibrationNotReleasedDetails,
  zCalibrationSupersededDetails,
  zCannotContributeToExperimentDetails,
  zDeviceHasCalibrationRunsDetails,
  zDeviceNameMissingDetails,
  zDeviceNameUnfitForUnitDetails,
  zDeviceNotManagedDetails,
  zDeviceRetiredDetails,
  zDeviceServesHiddenExperimentsDetails,
  zDraftOutOfRangeDetails,
  zExperimentArchivedDetails,
  zFamilyNeverConnectsDetails,
  zFamilyTakesNoSettingsImageDetails,
  zFirmwareNotReportedDetails,
  zFirmwareOutOfRangeDetails,
  zFitCoefficientOutOfRangeDetails,
  zFlashAlreadyFinishedDetails,
  zNoDetails,
  zNoFirmwareForFamilyDetails,
  zNoOpenDraftDetails,
  zRigInstrumentMismatchDetails,
  zNoReleasePickedDetails,
  zOutputSchemaFailedDetails,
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
  zSerialAlreadyRegisteredDetails,
  zSerialInOtherOrganizationDetails,
  zTestRunNotApprovableDetails,
  zThingNameMismatchDetails,
  zTimezoneNotInFirmwareDetails,
  zTransferRefusalDetails,
  zUnitIsOtherDeviceDetails,
  zUnitLookupFailedDetails,
  zUnitMismatchDetails,
  zUnitNameMismatchDetails,
  zUnitNotComparableDetails,
  zUnitSwappedDetails,
  zUnitWriteUnfinishedDetails,
  zWrongChipDetails,
} from "./errors.ts";

describe("REASON_CODES", () => {
  it("lists UNIT_MISMATCH with its values schema", () => {
    expect(REASON_CODES.UNIT_MISMATCH).toBe(zUnitMismatchDetails);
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

  it("lists every transfer refusal with values its sentence does not need", () => {
    expect(REASON_CODES.TRANSFER_DISABLED).toBe(zTransferRefusalDetails);
    expect(REASON_CODES.TRANSFER_NOT_FOUND).toBe(zTransferRefusalDetails);
    expect(REASON_CODES.TRANSFER_NOT_MANAGER).toBe(zTransferRefusalDetails);
    expect(REASON_CODES.TRANSFER_PHONE_DEVICE).toBe(zTransferRefusalDetails);
    expect(REASON_CODES.TRANSFER_SAME_ORGANIZATION).toBe(zTransferRefusalDetails);
    expect(REASON_CODES.TRANSFER_NOT_SOURCE_ADMIN).toBe(zTransferRefusalDetails);
    expect(REASON_CODES.TRANSFER_NOT_TARGET_MEMBER).toBe(zTransferRefusalDetails);
  });

  it("lists the flash codes with their values schemas", () => {
    expect(REASON_CODES.NO_FIRMWARE_FOR_FAMILY).toBe(zNoFirmwareForFamilyDetails);
    expect(REASON_CODES.FLASH_ALREADY_FINISHED).toBe(zFlashAlreadyFinishedDetails);
    expect(REASON_CODES.IMAGE_DIGEST_MISMATCH).toBe(zReleaseFileDetails);
    expect(REASON_CODES.WRONG_CHIP).toBe(zWrongChipDetails);
    expect(REASON_CODES.UNIT_SWAPPED).toBe(zUnitSwappedDetails);
    expect(REASON_CODES.UNIT_IS_OTHER_DEVICE).toBe(zUnitIsOtherDeviceDetails);
    expect(REASON_CODES.UNIT_LOOKUP_FAILED).toBe(zUnitLookupFailedDetails);
    expect(REASON_CODES.PARTITION_TABLE_MISMATCH).toBe(zNoDetails);
    expect(REASON_CODES.RESTART_TIMEOUT).toBe(zRestartTimeoutDetails);
    expect(REASON_CODES.RESTART_VERSION_MISMATCH).toBe(zRestartVersionMismatchDetails);
  });

  it("lists the group flash codes with their values schemas", () => {
    expect(REASON_CODES.ALREADY_ON_RELEASE).toBe(zAlreadyOnReleaseDetails);
    expect(REASON_CODES.RELEASE_OLDER_THAN_UNIT).toBe(zReleaseOlderThanUnitDetails);
    expect(REASON_CODES.NO_RELEASE_PICKED).toBe(zNoReleasePickedDetails);
    expect(REASON_CODES.RELEASES_NOT_READ).toBe(zReleasesNotReadDetails);
    expect(REASON_CODES.UNIT_NOT_CONNECTED).toBe(zNoDetails);
    expect(REASON_CODES.UNIT_SILENT).toBe(zNoDetails);
    expect(REASON_CODES.UNIT_NOT_COMPARABLE).toBe(zUnitNotComparableDetails);
    expect(REASON_CODES.FLASH_NOT_RECORDED).toBe(zNoDetails);
  });

  it("lists the settings image and onboarding refusals with their values schemas", () => {
    expect(REASON_CODES.FAMILY_TAKES_NO_SETTINGS_IMAGE).toBe(zFamilyTakesNoSettingsImageDetails);
    expect(REASON_CODES.TIMEZONE_NOT_IN_FIRMWARE).toBe(zTimezoneNotInFirmwareDetails);
    expect(REASON_CODES.DEVICE_NAME_MISSING).toBe(zDeviceNameMissingDetails);
    expect(REASON_CODES.DEVICE_NAME_UNFIT_FOR_UNIT).toBe(zDeviceNameUnfitForUnitDetails);
    expect(REASON_CODES.DEVICE_RETIRED).toBe(zDeviceRetiredDetails);
    expect(REASON_CODES.CANNOT_CONTRIBUTE_TO_EXPERIMENT).toBe(zCannotContributeToExperimentDetails);
    expect(REASON_CODES.EXPERIMENT_ARCHIVED).toBe(zExperimentArchivedDetails);
    expect(REASON_CODES.DEVICE_SERVES_HIDDEN_EXPERIMENTS).toBe(
      zDeviceServesHiddenExperimentsDetails,
    );
  });

  it("lists the credentials write codes with their values schemas", () => {
    expect(REASON_CODES.THING_NAME_MISMATCH).toBe(zThingNameMismatchDetails);
    expect(REASON_CODES.THING_NAME_UNREADABLE).toBe(zNoDetails);
    expect(REASON_CODES.CREDENTIALS_WRITE_ALREADY_FINISHED).toBe(zNoDetails);
    expect(REASON_CODES.CREDENTIALS_REPLACED).toBe(zNoDetails);
    expect(REASON_CODES.SETTINGS_IMAGE_NOT_RECEIVED).toBe(zNoDetails);
    expect(REASON_CODES.SETTINGS_IMAGE_NOT_BUILT).toBe(zNoDetails);
    expect(REASON_CODES.RELEASE_UNREADABLE).toBe(zNoDetails);
    expect(REASON_CODES.RECORD_REFUSED).toBe(zNoDetails);
  });

  it("lists the group credentials codes with their values schemas", () => {
    expect(REASON_CODES.SETTINGS_IMAGE_NOT_ISSUED).toBe(zNoDetails);
    expect(REASON_CODES.UNIT_NAMES_NO_FIRMWARE).toBe(zNoDetails);
  });

  it("names the device in a bench reference refusal", () => {
    expect(REASON_CODES.BENCH_REFERENCE).toBe(zBenchReferenceDetails);
  });

  it("lists the version gate refusals with their values schemas", () => {
    expect(REASON_CODES.FIRMWARE_NOT_REPORTED).toBe(zFirmwareNotReportedDetails);
    expect(REASON_CODES.NO_OPEN_DRAFT).toBe(zNoOpenDraftDetails);
    expect(REASON_CODES.DRAFT_OUT_OF_RANGE).toBe(zDraftOutOfRangeDetails);
  });

  it("lists the release check refusals with their values schemas", () => {
    expect(REASON_CODES.RELEASE_NOT_SIGNED).toBe(zReleaseVersionDetails);
    expect(REASON_CODES.RELEASE_CHIP_MISMATCH).toBe(zReleaseChipMismatchDetails);
    expect(REASON_CODES.RELEASE_VERSION_MISMATCH).toBe(zReleaseVersionMismatchDetails);
    expect(REASON_CODES.RELEASE_STORAGE_MISMATCH).toBe(zReleaseStorageMismatchDetails);
    expect(REASON_CODES.UNIT_WRITE_UNFINISHED).toBe(zUnitWriteUnfinishedDetails);
  });

  it("names the role in a refusal of another instrument than the rig names", () => {
    expect(REASON_CODES.RIG_INSTRUMENT_MISMATCH).toBe(zRigInstrumentMismatchDetails);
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
  it("names no calibration", () => {
    const result = zTestRunNotApprovableDetails.safeParse({ definitionName: "A private draft" });

    expect(result.success && result.data).toEqual({});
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

describe("zTransferRefusalDetails", () => {
  it("sends nothing on, even when the error carries more", () => {
    const result = zTransferRefusalDetails.safeParse({ organizationId: "o-1", userId: "u-1" });

    expect(result.success && result.data).toEqual({});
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

describe("zOutputSchemaFailedDetails", () => {
  it("keeps each check's code and values and drops its English message", () => {
    const result = zOutputSchemaFailedDetails.safeParse({
      checks: [
        {
          code: "COEFFICIENT_ABOVE_MAX",
          values: { coefficient: "par.slope", value: 24.5, max: 10 },
          message: "Coefficient 'par.slope' is 24.5, above the allowed maximum 10",
        },
        { code: "SCHEMA_BLOCK_MISSING", values: { block: "baseline" } },
      ],
    });

    expect(result.success && result.data).toEqual({
      checks: [
        {
          code: "COEFFICIENT_ABOVE_MAX",
          values: { coefficient: "par.slope", value: 24.5, max: 10 },
        },
        { code: "SCHEMA_BLOCK_MISSING", values: { block: "baseline" } },
      ],
    });
  });

  it("refuses a check whose values do not match its code", () => {
    const result = zOutputSchemaFailedDetails.safeParse({
      checks: [{ code: "COEFFICIENT_ABOVE_MAX", values: { coefficient: "par.slope" } }],
    });

    expect(result.success).toBe(false);
  });
});

describe("zFitCoefficientOutOfRangeDetails", () => {
  it("accepts a value the fit could not compute and an unbounded side as null", () => {
    const values = { coefficient: "slope", value: null, min: 0.1, max: null };

    expect(zFitCoefficientOutOfRangeDetails.parse(values)).toEqual(values);
  });
});

describe("isReasonCode", () => {
  it("accepts a listed code", () => {
    expect(isReasonCode("UNIT_MISMATCH")).toBe(true);
    expect(isReasonCode("OUTPUT_SCHEMA_FAILED")).toBe(true);
    expect(isReasonCode("FIT_R2_BELOW_MIN")).toBe(true);
    expect(isReasonCode("TEST_RUN_NOT_APPROVABLE")).toBe(true);
    expect(isReasonCode("FIRMWARE_OUT_OF_RANGE")).toBe(true);
    expect(isReasonCode("CALIBRATION_NOT_RELEASED")).toBe(true);
    expect(isReasonCode("FIRMWARE_NOT_REPORTED")).toBe(true);
    expect(isReasonCode("NO_OPEN_DRAFT")).toBe(true);
    expect(isReasonCode("DRAFT_OUT_OF_RANGE")).toBe(true);
    expect(isReasonCode("TRANSFER_PHONE_DEVICE")).toBe(true);
  });

  it("refuses an unlisted code and a name every object inherits", () => {
    expect(isReasonCode("BAD_REQUEST")).toBe(false);
    expect(isReasonCode("toString")).toBe(false);
  });
});

describe("isFitValueCheck", () => {
  it("accepts a fit check that carries the value it found", () => {
    expect(isFitValueCheck("FIT_R2_BELOW_MIN")).toBe(true);
  });

  it("refuses a fit check without a value and an output schema check", () => {
    expect(isFitValueCheck("FIT_NO_SPAN")).toBe(false);
    expect(isFitValueCheck("COEFFICIENT_ABOVE_MAX")).toBe(false);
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

describe("zThingNameMismatchDetails", () => {
  it("keeps both thing names and drops any other field", () => {
    expect(
      zThingNameMismatchDetails.parse({ expected: "ambyte_A", reported: "ambyte_B", mac: "x" }),
    ).toEqual({ expected: "ambyte_A", reported: "ambyte_B" });
  });
});

describe("zBenchReferenceDetails", () => {
  it("keeps the device serial and drops any other field", () => {
    const result = zBenchReferenceDetails.safeParse({
      deviceSerial: "A4:CF:12:AA:93:B0",
      benchReferenceBy: "u-1",
    });

    expect(result.success && result.data).toEqual({ deviceSerial: "A4:CF:12:AA:93:B0" });
  });

  it("refuses values without the device serial", () => {
    expect(zBenchReferenceDetails.safeParse({}).success).toBe(false);
  });
});

describe("zUnitNameMismatchDetails", () => {
  it("is listed, with both names", () => {
    expect(REASON_CODES.UNIT_NAME_MISMATCH).toBe(zUnitNameMismatchDetails);
    expect(
      zUnitNameMismatchDetails.safeParse({ registeredName: "Ambit 07", unitName: "Ambit 0" })
        .success,
    ).toBe(true);
  });

  it("refuses values without the name the unit read back", () => {
    expect(zUnitNameMismatchDetails.safeParse({ registeredName: "Ambit 07" }).success).toBe(false);
  });
});

describe("zFirmwareNotReportedDetails", () => {
  it("keeps each released range and drops any other field", () => {
    const ranges = [{ version: 1, minFirmwareVersion: "1.03", maxFirmwareVersion: null }];

    const result = zFirmwareNotReportedDetails.safeParse({ ranges, definitionId: "d-1" });

    expect(result.success && result.data).toEqual({ ranges });
  });
});

describe("zNoOpenDraftDetails", () => {
  it("keeps the calibration's name and drops any other field", () => {
    const result = zNoOpenDraftDetails.safeParse({
      definitionName: "MiniPAR PAR calibration",
      definitionId: "d-1",
    });

    expect(result.success && result.data).toEqual({ definitionName: "MiniPAR PAR calibration" });
  });
});

describe("zDraftOutOfRangeDetails", () => {
  it("keeps the calibration's name and the draft's range, and drops any other field", () => {
    const range = { minFirmwareVersion: "1.06", maxFirmwareVersion: null };

    const result = zDraftOutOfRangeDetails.safeParse({
      definitionName: "MiniPAR PAR calibration",
      range: { ...range, script: "submit({})" },
      definitionId: "d-1",
    });

    expect(result.success && result.data).toEqual({
      definitionName: "MiniPAR PAR calibration",
      range,
    });
  });
});
