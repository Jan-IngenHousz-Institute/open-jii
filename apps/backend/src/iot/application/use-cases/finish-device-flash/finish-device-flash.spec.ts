import { StatusCodes } from "http-status-codes";

import { assertFailure, assertSuccess } from "../../../../common/utils/fp-utils";
import { TestHarness } from "../../../../test/test-harness";
import { IotDeviceActionRepository } from "../../../core/repositories/iot-device-action.repository";
import { StartDeviceFlashUseCase } from "../start-device-flash/start-device-flash";
import { FinishDeviceFlashUseCase } from "./finish-device-flash";

const RELEASE = { tag: "v1.4.0", version: "1.4.0" };

const FAILURE = {
  step: "write_app",
  code: "UNIT_MISMATCH" as const,
  values: { deviceSerial: "A4:CF:12:AA:93:B0", reportedSerial: "a4cf12aa93b1" },
  deviceMessage: "E (412) esp_image: image at 0x10000 has invalid magic byte",
};

describe("FinishDeviceFlashUseCase", () => {
  const testApp = TestHarness.App;
  let useCase: FinishDeviceFlashUseCase;
  let userId: string;
  let deviceId: string;
  let flashId: string;

  beforeAll(async () => {
    await testApp.setup();
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    userId = await testApp.createTestUser({ name: "Bench Operator" });
    useCase = testApp.module.get(FinishDeviceFlashUseCase);

    const device = await testApp.createIotDevice({ createdBy: userId, deviceType: "ambit" });
    deviceId = device.id;
    const started = await testApp.module
      .get(StartDeviceFlashUseCase)
      .execute({ deviceId, ...RELEASE }, userId);
    assertSuccess(started);
    flashId = started.value.id;
  });

  afterEach(() => {
    testApp.afterEach();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  it("finishes a started flash as succeeded", async () => {
    const result = await useCase.execute({ deviceId, flashId, outcome: "succeeded" }, userId);

    assertSuccess(result);
    expect(result.value.outcome).toBe("succeeded");
    expect(result.value.failure).toBeNull();
    expect(result.value.finishedAt).toBeInstanceOf(Date);
    expect(result.value.written).toEqual(RELEASE);
  });

  it("stores a failure with its step, reason code, values and device message", async () => {
    const result = await useCase.execute(
      { deviceId, flashId, outcome: "failed", failure: FAILURE },
      userId,
    );

    assertSuccess(result);
    expect(result.value.outcome).toBe("failed");
    expect(result.value.failure).toEqual(FAILURE);
  });

  // A line read at the wrong baud rate carries NULs, which jsonb cannot hold.
  it("drops U+0000 from what the unit printed and from the values, and keeps the failure", async () => {
    const result = await useCase.execute(
      {
        deviceId,
        flashId,
        outcome: "failed",
        failure: {
          ...FAILURE,
          values: { deviceSerial: "A4:CF:12:AA:93:B0", reportedSerial: "a4cf\u000012aa93b1" },
          deviceMessage: "ets Jun  8 2016\u0000\u0000rst:0x1",
        },
      },
      userId,
    );

    assertSuccess(result);
    const stored = await testApp.module.get(IotDeviceActionRepository).findFlash(deviceId, flashId);
    assertSuccess(stored);
    expect(stored.value?.outcome).toBe("failed");
    expect(stored.value?.failure).toEqual({
      ...FAILURE,
      values: { deviceSerial: "A4:CF:12:AA:93:B0", reportedSerial: "a4cf12aa93b1" },
      deviceMessage: "ets Jun  8 2016rst:0x1",
    });
  });

  it("refuses a second finish with a reason code and keeps the first result", async () => {
    await useCase.execute({ deviceId, flashId, outcome: "failed", failure: FAILURE }, userId);

    const result = await useCase.execute({ deviceId, flashId, outcome: "succeeded" }, userId);

    assertFailure(result);
    expect(result.error.code).toBe("FLASH_ALREADY_FINISHED");
    expect(result.error.statusCode).toBe(StatusCodes.CONFLICT);
    const kept = await testApp.module.get(IotDeviceActionRepository).findFlash(deviceId, flashId);
    assertSuccess(kept);
    expect(kept.value?.outcome).toBe("failed");
    expect(kept.value?.failure).toEqual(FAILURE);
  });

  it("refuses a flash that belongs to another device", async () => {
    const other = await testApp.createIotDevice({ createdBy: userId, deviceType: "ambit" });

    const result = await useCase.execute(
      { deviceId: other.id, flashId, outcome: "succeeded" },
      userId,
    );

    assertFailure(result);
    expect(result.error.code).toBe("IOT_DEVICE_FLASH_NOT_FOUND");
    expect(result.error.statusCode).toBe(StatusCodes.NOT_FOUND);
  });
});
