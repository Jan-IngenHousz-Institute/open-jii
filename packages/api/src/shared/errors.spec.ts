import { describe, expect, it } from "vitest";

import {
  REASON_CODES,
  isReasonCode,
  zFlashAlreadyFinishedDetails,
  zNoDetails,
  zNoFirmwareForFamilyDetails,
  zReasonCode,
  zReleaseFileDetails,
  zRestartTimeoutDetails,
  zRestartVersionMismatchDetails,
  zUnitMismatchDetails,
  zWrongChipDetails,
} from "./errors.ts";

describe("REASON_CODES", () => {
  it("lists every code with its values schema", () => {
    expect(Object.keys(REASON_CODES)).toEqual([
      "UNIT_MISMATCH",
      "NO_FIRMWARE_FOR_FAMILY",
      "FLASH_ALREADY_FINISHED",
      "RELEASE_DOWNLOAD_FAILED",
      "IMAGE_DIGEST_MISMATCH",
      "RELEASE_LAYOUT_REFUSED",
      "BOOTLOADER_NO_ANSWER",
      "WRONG_CHIP",
      "PARTITION_TABLE_MISMATCH",
      "FLASH_WRITE_FAILED",
      "FLASH_VERIFY_MISMATCH",
      "RESTART_TIMEOUT",
      "RESTART_VERSION_MISMATCH",
    ]);
    expect(REASON_CODES.UNIT_MISMATCH).toBe(zUnitMismatchDetails);
    expect(REASON_CODES.NO_FIRMWARE_FOR_FAMILY).toBe(zNoFirmwareForFamilyDetails);
    expect(REASON_CODES.FLASH_ALREADY_FINISHED).toBe(zFlashAlreadyFinishedDetails);
    expect(REASON_CODES.IMAGE_DIGEST_MISMATCH).toBe(zReleaseFileDetails);
    expect(REASON_CODES.WRONG_CHIP).toBe(zWrongChipDetails);
    expect(REASON_CODES.PARTITION_TABLE_MISMATCH).toBe(zNoDetails);
    expect(REASON_CODES.RESTART_TIMEOUT).toBe(zRestartTimeoutDetails);
    expect(REASON_CODES.RESTART_VERSION_MISMATCH).toBe(zRestartVersionMismatchDetails);
  });
});

describe("zReasonCode", () => {
  it("accepts exactly the listed codes", () => {
    expect(zReasonCode.options).toEqual(Object.keys(REASON_CODES));
    expect(zReasonCode.safeParse("BAD_REQUEST").success).toBe(false);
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
