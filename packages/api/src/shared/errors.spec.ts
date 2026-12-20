import { describe, expect, it } from "vitest";

import {
  REASON_CODES,
  isReasonCode,
  zUnitMismatchDetails,
  zUnitNameMismatchDetails,
} from "./errors.ts";

describe("REASON_CODES", () => {
  it("lists UNIT_MISMATCH with its values schema", () => {
    expect(REASON_CODES.UNIT_MISMATCH).toBe(zUnitMismatchDetails);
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
