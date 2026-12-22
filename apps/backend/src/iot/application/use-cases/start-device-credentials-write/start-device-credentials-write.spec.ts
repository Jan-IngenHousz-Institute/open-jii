import { StatusCodes } from "http-status-codes";

import { assertFailure, assertSuccess } from "../../../../common/utils/fp-utils";
import { TestHarness } from "../../../../test/test-harness";
import { StartDeviceCredentialsWriteUseCase } from "./start-device-credentials-write";

describe("StartDeviceCredentialsWriteUseCase", () => {
  const testApp = TestHarness.App;
  let useCase: StartDeviceCredentialsWriteUseCase;
  let userId: string;
  let experimentId: string;

  beforeAll(async () => {
    await testApp.setup();
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    userId = await testApp.createTestUser({ name: "Bench Operator" });
    useCase = testApp.module.get(StartDeviceCredentialsWriteUseCase);
    const { experiment } = await testApp.createExperiment({ name: "Canopy", userId });
    experimentId = experiment.id;
  });

  afterEach(() => {
    testApp.afterEach();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  it("starts a credentials write with the device's thing name, the experiment and its certificate", async () => {
    const device = await testApp.createIotDevice({
      createdBy: userId,
      deviceType: "ambyte",
      thingName: "ambyte_E8:F6:0A:B1:1D:D4",
      status: "active",
      certificateId: "cert-bench",
    });

    const result = await useCase.execute({ deviceId: device.id, experimentId }, userId);

    assertSuccess(result);
    expect(result.value).toMatchObject({
      deviceId: device.id,
      kind: "credentials",
      channel: "bench",
      outcome: "started",
      failure: null,
      finishedAt: null,
      performedBy: { id: userId, name: "Bench Operator" },
      written: {
        thingName: "ambyte_E8:F6:0A:B1:1D:D4",
        experimentId,
        certificateId: "cert-bench",
      },
    });
  });

  it("refuses a family that takes no settings image", async () => {
    const device = await testApp.createIotDevice({ createdBy: userId, deviceType: "ambit" });

    const result = await useCase.execute({ deviceId: device.id, experimentId }, userId);

    assertFailure(result);
    expect(result.error.code).toBe("FAMILY_TAKES_NO_SETTINGS_IMAGE");
    expect(result.error.details).toEqual({ productName: "Ambit" });
  });

  it("refuses a device that does not exist", async () => {
    const result = await useCase.execute(
      { deviceId: "00000000-0000-4000-8000-000000000000", experimentId },
      userId,
    );

    assertFailure(result);
    expect(result.error.code).toBe("IOT_DEVICE_NOT_FOUND");
    expect(result.error.statusCode).toBe(StatusCodes.NOT_FOUND);
  });
});
