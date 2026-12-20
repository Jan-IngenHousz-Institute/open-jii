import { describe, expect, it } from "vitest";

import {
  REASON_CODES,
  isReasonCode,
  zTransferOrganizationRefusalDetails,
  zTransferRefusalDetails,
  zUnitMismatchDetails,
} from "./errors.ts";

describe("REASON_CODES", () => {
  it("lists UNIT_MISMATCH with its values schema", () => {
    expect(REASON_CODES.UNIT_MISMATCH).toBe(zUnitMismatchDetails);
  });

  it("names the resource in every transfer refusal, and the destination where it is the reason", () => {
    expect(REASON_CODES.TRANSFER_DISABLED).toBe(zTransferRefusalDetails);
    expect(REASON_CODES.TRANSFER_NOT_FOUND).toBe(zTransferRefusalDetails);
    expect(REASON_CODES.TRANSFER_NOT_MANAGER).toBe(zTransferRefusalDetails);
    expect(REASON_CODES.TRANSFER_PHONE_DEVICE).toBe(zTransferRefusalDetails);
    expect(REASON_CODES.TRANSFER_NOT_SOURCE_ADMIN).toBe(zTransferRefusalDetails);
    expect(REASON_CODES.TRANSFER_SAME_ORGANIZATION).toBe(zTransferOrganizationRefusalDetails);
    expect(REASON_CODES.TRANSFER_NOT_TARGET_MEMBER).toBe(zTransferOrganizationRefusalDetails);
  });
});

describe("zTransferOrganizationRefusalDetails", () => {
  it("keeps the resource and the organization and drops any other field", () => {
    const result = zTransferOrganizationRefusalDetails.safeParse({
      resourceType: "device",
      resourceId: "d-1",
      organizationId: "o-1",
      userId: "u-1",
    });

    expect(result.success && result.data).toEqual({
      resourceType: "device",
      resourceId: "d-1",
      organizationId: "o-1",
    });
  });

  it("refuses values without the organization", () => {
    expect(
      zTransferOrganizationRefusalDetails.safeParse({ resourceType: "device", resourceId: "d-1" })
        .success,
    ).toBe(false);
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
