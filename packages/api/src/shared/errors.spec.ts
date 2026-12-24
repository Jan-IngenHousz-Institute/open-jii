import { describe, expect, it } from "vitest";

import {
  REASON_CODES,
  isFitValueCheck,
  isReasonCode,
  zCalibrationSupersededDetails,
  zFitCoefficientOutOfRangeDetails,
  zOutputSchemaFailedDetails,
  zUnitMismatchDetails,
} from "./errors.ts";

describe("REASON_CODES", () => {
  it("lists UNIT_MISMATCH with its values schema", () => {
    expect(REASON_CODES.UNIT_MISMATCH).toBe(zUnitMismatchDetails);
  });

  it("lists CALIBRATION_SUPERSEDED with its values schema", () => {
    expect(REASON_CODES.CALIBRATION_SUPERSEDED).toBe(zCalibrationSupersededDetails);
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
