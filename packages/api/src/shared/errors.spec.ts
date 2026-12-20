import { describe, expect, it } from "vitest";

import {
  REASON_CODES,
  isReasonCode,
  zBenchReferenceDetails,
  zUnitMismatchDetails,
} from "./errors.ts";

describe("REASON_CODES", () => {
  it("lists UNIT_MISMATCH with its values schema", () => {
    expect(REASON_CODES.UNIT_MISMATCH).toBe(zUnitMismatchDetails);
  });

  it("lists BENCH_REFERENCE with its values schema", () => {
    expect(REASON_CODES.BENCH_REFERENCE).toBe(zBenchReferenceDetails);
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
    expect(isReasonCode("BENCH_REFERENCE")).toBe(true);
  });

  it("refuses an unlisted code and a name every object inherits", () => {
    expect(isReasonCode("BAD_REQUEST")).toBe(false);
    expect(isReasonCode("toString")).toBe(false);
  });
});
