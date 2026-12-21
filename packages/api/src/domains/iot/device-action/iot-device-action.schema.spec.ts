import { describe, expect, it } from "vitest";

import {
  MAX_DEVICE_MESSAGE_LENGTH,
  zDeviceActionFailure,
  zFinishDeviceFlashBody,
  zReportedDeviceActionFailure,
  zStartDeviceFlashBody,
} from "./iot-device-action.schema.ts";

const DEVICE_ID = "11111111-1111-4111-8111-111111111111";
const FLASH_ID = "22222222-2222-4222-8222-222222222222";

const FAILURE = {
  step: "write_app",
  code: "UNIT_MISMATCH",
  values: { deviceSerial: "A4:CF:12:AA:93:B0", reportedSerial: "a4cf12aa93b1" },
  deviceMessage: "E (412) esp_image: image at 0x10000 has invalid magic byte",
};

describe("zStartDeviceFlashBody", () => {
  it("takes the release tag and the version its manifest names", () => {
    const result = zStartDeviceFlashBody.safeParse({
      deviceId: DEVICE_ID,
      tag: "v1.4.0-rc.3",
      version: "1.4.0",
    });

    expect(result.success).toBe(true);
  });

  it("refuses a version that is not one", () => {
    const result = zStartDeviceFlashBody.safeParse({
      deviceId: DEVICE_ID,
      tag: "v1.4.0",
      version: "latest",
    });

    expect(result.success).toBe(false);
  });
});

describe("zReportedDeviceActionFailure", () => {
  it("keeps the step, the reason code, its values and the device message", () => {
    expect(zReportedDeviceActionFailure.parse(FAILURE)).toEqual(FAILURE);
  });

  it("refuses a code the contract does not list", () => {
    expect(
      zReportedDeviceActionFailure.safeParse({ ...FAILURE, code: "BAD_REQUEST" }).success,
    ).toBe(false);
  });

  it("refuses values missing a field the reason code declares", () => {
    const result = zReportedDeviceActionFailure.safeParse({
      ...FAILURE,
      values: { deviceSerial: "A4:CF:12:AA:93:B0" },
    });

    expect(result.success).toBe(false);
  });

  it("refuses a value the reason code does not declare", () => {
    const result = zReportedDeviceActionFailure.safeParse({
      ...FAILURE,
      values: { ...FAILURE.values, firmware: "1.4.0" },
    });

    expect(result.success).toBe(false);
  });

  it("refuses a step that is not a short identifier", () => {
    expect(
      zReportedDeviceActionFailure.safeParse({ ...FAILURE, step: "Write the app" }).success,
    ).toBe(false);
    expect(
      zReportedDeviceActionFailure.safeParse({ ...FAILURE, step: "a".repeat(65) }).success,
    ).toBe(false);
  });

  it("refuses a device message longer than a firmware line can run", () => {
    const deviceMessage = "x".repeat(MAX_DEVICE_MESSAGE_LENGTH + 1);

    expect(zReportedDeviceActionFailure.safeParse({ ...FAILURE, deviceMessage }).success).toBe(
      false,
    );
  });
});

describe("zDeviceActionFailure", () => {
  it("keeps a stored failure whose values no longer fit its code", () => {
    const stored = { step: "write_app", code: "UNIT_MISMATCH", values: { serial: "a4cf12aa93b1" } };

    expect(zDeviceActionFailure.parse(stored)).toEqual(stored);
  });

  it("refuses a stored code the contract does not list", () => {
    expect(zDeviceActionFailure.safeParse({ ...FAILURE, code: "BAD_REQUEST" }).success).toBe(false);
  });
});

describe("zFinishDeviceFlashBody", () => {
  const path = { deviceId: DEVICE_ID, flashId: FLASH_ID };

  it("takes a success without a failure", () => {
    expect(zFinishDeviceFlashBody.safeParse({ ...path, outcome: "succeeded" }).success).toBe(true);
  });

  it("takes a failure with what stopped it", () => {
    const result = zFinishDeviceFlashBody.safeParse({
      ...path,
      outcome: "failed",
      failure: FAILURE,
    });

    expect(result.success).toBe(true);
  });

  it("refuses a failure without what stopped it, and a success with it", () => {
    expect(zFinishDeviceFlashBody.safeParse({ ...path, outcome: "failed" }).success).toBe(false);
    expect(
      zFinishDeviceFlashBody.safeParse({ ...path, outcome: "succeeded", failure: FAILURE }).success,
    ).toBe(false);
  });

  it("refuses to finish a flash as still started", () => {
    expect(zFinishDeviceFlashBody.safeParse({ ...path, outcome: "started" }).success).toBe(false);
  });
});
