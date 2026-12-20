import { describe, expect, it } from "vitest";

import {
  REASON_CODES,
  isReasonCode,
  zTransferRefusalDetails,
  zUnitMismatchDetails,
} from "./errors.ts";

describe("REASON_CODES", () => {
  it("lists UNIT_MISMATCH with its values schema", () => {
    expect(REASON_CODES.UNIT_MISMATCH).toBe(zUnitMismatchDetails);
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

describe("isReasonCode", () => {
  it("accepts a listed code", () => {
    expect(isReasonCode("UNIT_MISMATCH")).toBe(true);
    expect(isReasonCode("TRANSFER_PHONE_DEVICE")).toBe(true);
  });

  it("refuses an unlisted code and a name every object inherits", () => {
    expect(isReasonCode("BAD_REQUEST")).toBe(false);
    expect(isReasonCode("toString")).toBe(false);
  });
});
