import { describe, expect, it } from "vitest";

import {
  REASON_CODES,
  isReasonCode,
  zCannotContributeToExperimentDetails,
  zDeviceHasCalibrationRunsDetails,
  zDeviceNameMissingDetails,
  zDeviceNameUnfitForUnitDetails,
  zDeviceRetiredDetails,
  zDeviceServesHiddenExperimentsDetails,
  zExperimentArchivedDetails,
  zFamilyNeverConnectsDetails,
  zFamilyTakesNoSettingsImageDetails,
  zReasonRefusal,
  zSerialInOtherOrganizationDetails,
  zTimezoneNotInFirmwareDetails,
  zUnitMismatchDetails,
} from "./errors.ts";

describe("REASON_CODES", () => {
  it("lists UNIT_MISMATCH with its values schema", () => {
    expect(REASON_CODES.UNIT_MISMATCH).toBe(zUnitMismatchDetails);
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

  it("lists the settings image refusals with their values schemas", () => {
    expect(REASON_CODES.FAMILY_TAKES_NO_SETTINGS_IMAGE).toBe(zFamilyTakesNoSettingsImageDetails);
    expect(REASON_CODES.TIMEZONE_NOT_IN_FIRMWARE).toBe(zTimezoneNotInFirmwareDetails);
    expect(REASON_CODES.DEVICE_NAME_MISSING).toBe(zDeviceNameMissingDetails);
    expect(REASON_CODES.DEVICE_NAME_UNFIT_FOR_UNIT).toBe(zDeviceNameUnfitForUnitDetails);
    expect(REASON_CODES.DEVICE_RETIRED).toBe(zDeviceRetiredDetails);
  });

  it("lists the onboarding refusals with their values schemas", () => {
    expect(REASON_CODES.CANNOT_CONTRIBUTE_TO_EXPERIMENT).toBe(zCannotContributeToExperimentDetails);
    expect(REASON_CODES.EXPERIMENT_ARCHIVED).toBe(zExperimentArchivedDetails);
    expect(REASON_CODES.DEVICE_SERVES_HIDDEN_EXPERIMENTS).toBe(
      zDeviceServesHiddenExperimentsDetails,
    );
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
  });

  it("refuses an unlisted code and a name every object inherits", () => {
    expect(isReasonCode("BAD_REQUEST")).toBe(false);
    expect(isReasonCode("toString")).toBe(false);
  });
});
