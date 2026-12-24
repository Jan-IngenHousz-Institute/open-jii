import { describe, expect, it } from "vitest";

import {
  REASON_CODES,
  isReasonCode,
  zCalibrationNotReleasedDetails,
  zDraftOutOfRangeDetails,
  zFirmwareNotReportedDetails,
  zFirmwareOutOfRangeDetails,
  zNoOpenDraftDetails,
  zTestRunNotApprovableDetails,
  zUnitMismatchDetails,
} from "./errors.ts";

describe("REASON_CODES", () => {
  it("lists UNIT_MISMATCH with its values schema", () => {
    expect(REASON_CODES.UNIT_MISMATCH).toBe(zUnitMismatchDetails);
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

  it("lists FIRMWARE_NOT_REPORTED with its values schema", () => {
    expect(REASON_CODES.FIRMWARE_NOT_REPORTED).toBe(zFirmwareNotReportedDetails);
  });

  it("lists NO_OPEN_DRAFT with its values schema", () => {
    expect(REASON_CODES.NO_OPEN_DRAFT).toBe(zNoOpenDraftDetails);
  });

  it("lists DRAFT_OUT_OF_RANGE with its values schema", () => {
    expect(REASON_CODES.DRAFT_OUT_OF_RANGE).toBe(zDraftOutOfRangeDetails);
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

describe("zTestRunNotApprovableDetails", () => {
  it("keeps the calibration's name and drops any other field", () => {
    const result = zTestRunNotApprovableDetails.safeParse({
      definitionName: "MiniPAR PAR calibration",
      runId: "r-1",
    });

    expect(result.success && result.data).toEqual({ definitionName: "MiniPAR PAR calibration" });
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
    expect(isReasonCode("FIRMWARE_NOT_REPORTED")).toBe(true);
    expect(isReasonCode("NO_OPEN_DRAFT")).toBe(true);
    expect(isReasonCode("DRAFT_OUT_OF_RANGE")).toBe(true);
  });

  it("refuses an unlisted code and a name every object inherits", () => {
    expect(isReasonCode("BAD_REQUEST")).toBe(false);
    expect(isReasonCode("toString")).toBe(false);
  });
});
