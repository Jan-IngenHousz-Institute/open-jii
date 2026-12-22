import { StatusCodes } from "http-status-codes";

import { assertFailure, assertSuccess } from "../../../../common/utils/fp-utils";
import { TestHarness } from "../../../../test/test-harness";
import { IotDeviceActionRepository } from "../../../core/repositories/iot-device-action.repository";
import { StartDeviceCredentialsWriteUseCase } from "../start-device-credentials-write/start-device-credentials-write";
import { FinishDeviceCredentialsWriteUseCase } from "./finish-device-credentials-write";

const FAILURE = {
  step: "check_identity",
  code: "THING_NAME_MISMATCH" as const,
  values: { expected: "ambyte_E8:F6:0A:B1:1D:D4", reported: "ambyte_{MAC}" },
  deviceMessage: "W (2301) mqtt: client id from Kconfig",
};

const CERTIFICATE_ID = "cert-bench";

describe("FinishDeviceCredentialsWriteUseCase", () => {
  const testApp = TestHarness.App;
  let useCase: FinishDeviceCredentialsWriteUseCase;
  let actions: IotDeviceActionRepository;
  let userId: string;
  let deviceId: string;
  let writeId: string;

  beforeAll(async () => {
    await testApp.setup();
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    userId = await testApp.createTestUser({ name: "Bench Operator" });
    useCase = testApp.module.get(FinishDeviceCredentialsWriteUseCase);
    actions = testApp.module.get(IotDeviceActionRepository);

    const { experiment } = await testApp.createExperiment({ name: "Canopy", userId });
    const device = await testApp.createIotDevice({
      createdBy: userId,
      deviceType: "ambyte",
      status: "active",
      certificateId: CERTIFICATE_ID,
    });
    deviceId = device.id;
    const started = await testApp.module
      .get(StartDeviceCredentialsWriteUseCase)
      .execute({ deviceId, experimentId: experiment.id }, userId);
    assertSuccess(started);
    writeId = started.value.id;
  });

  afterEach(() => {
    testApp.afterEach();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  const notOnUnit = async () => {
    const found = await actions.findCredentialsNotOnUnit([deviceId]);
    assertSuccess(found);
    return found.value.has(deviceId);
  };

  it("finishes a started write as succeeded and clears Credentials not on the unit yet", async () => {
    expect(await notOnUnit()).toBe(true);

    const result = await useCase.execute({ deviceId, writeId, outcome: "succeeded" }, userId);

    assertSuccess(result);
    expect(result.value.outcome).toBe("succeeded");
    expect(result.value.failure).toBeNull();
    expect(result.value.finishedAt).toBeInstanceOf(Date);
    expect(await notOnUnit()).toBe(false);
  });

  it("stores a failure with its reason and keeps the device marked", async () => {
    const result = await useCase.execute(
      { deviceId, writeId, outcome: "failed", failure: FAILURE },
      userId,
    );

    assertSuccess(result);
    expect(result.value.outcome).toBe("failed");
    expect(result.value.failure).toEqual(FAILURE);
    expect(await notOnUnit()).toBe(true);
  });

  it("refuses a second finish with a reason code and keeps the first result", async () => {
    await useCase.execute({ deviceId, writeId, outcome: "failed", failure: FAILURE }, userId);

    const result = await useCase.execute({ deviceId, writeId, outcome: "succeeded" }, userId);

    assertFailure(result);
    expect(result.error.code).toBe("CREDENTIALS_WRITE_ALREADY_FINISHED");
    expect(result.error.statusCode).toBe(StatusCodes.CONFLICT);
    const kept = await actions.findCredentialsWrite(deviceId, writeId);
    assertSuccess(kept);
    expect(kept.value?.outcome).toBe("failed");
  });

  it("refuses a write that belongs to another device", async () => {
    const other = await testApp.createIotDevice({ createdBy: userId, deviceType: "ambyte" });

    const result = await useCase.execute(
      { deviceId: other.id, writeId, outcome: "succeeded" },
      userId,
    );

    assertFailure(result);
    expect(result.error.code).toBe("IOT_DEVICE_CREDENTIALS_WRITE_NOT_FOUND");
    expect(result.error.statusCode).toBe(StatusCodes.NOT_FOUND);
  });

  it("refuses a flash's id as a credentials write", async () => {
    const flash = await actions.startFlash({
      deviceId,
      performedBy: userId,
      written: { tag: "v2.9.0", version: "2.9.0" },
    });
    assertSuccess(flash);

    const result = await useCase.execute(
      { deviceId, writeId: flash.value.id, outcome: "succeeded" },
      userId,
    );

    assertFailure(result);
    expect(result.error.code).toBe("IOT_DEVICE_CREDENTIALS_WRITE_NOT_FOUND");
  });

  it("judges a device by its latest write only", async () => {
    await useCase.execute({ deviceId, writeId, outcome: "failed", failure: FAILURE }, userId);
    const retry = await actions.startCredentialsWrite({
      deviceId,
      performedBy: userId,
      written: {
        thingName: "ambyte_1",
        experimentId: "00000000-0000-4000-8000-000000000001",
        certificateId: CERTIFICATE_ID,
      },
    });
    assertSuccess(retry);

    expect(await notOnUnit()).toBe(true);
    assertSuccess(
      await useCase.execute({ deviceId, writeId: retry.value.id, outcome: "succeeded" }, userId),
    );
    expect(await notOnUnit()).toBe(false);
  });
});
