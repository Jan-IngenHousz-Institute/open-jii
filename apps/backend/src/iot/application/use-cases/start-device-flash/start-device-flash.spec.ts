import { StatusCodes } from "http-status-codes";

import { deviceActions, eq } from "@repo/database";

import { assertFailure, assertSuccess } from "../../../../common/utils/fp-utils";
import { TestHarness } from "../../../../test/test-harness";
import { StartDeviceFlashUseCase } from "./start-device-flash";

const RELEASE = { tag: "v1.4.0-rc.3", version: "1.4.0" };

describe("StartDeviceFlashUseCase", () => {
  const testApp = TestHarness.App;
  let useCase: StartDeviceFlashUseCase;
  let userId: string;

  beforeAll(async () => {
    await testApp.setup();
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    userId = await testApp.createTestUser({ name: "Bench Operator" });
    useCase = testApp.module.get(StartDeviceFlashUseCase);
  });

  afterEach(() => {
    testApp.afterEach();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  it("records a bench flash as started, with the release it is about to write", async () => {
    const device = await testApp.createIotDevice({ createdBy: userId, deviceType: "ambit" });

    const result = await useCase.execute({ deviceId: device.id, ...RELEASE }, userId);

    assertSuccess(result);
    expect(result.value).toMatchObject({
      deviceId: device.id,
      kind: "flash",
      channel: "bench",
      performedBy: { id: userId, name: "Bench Operator" },
      written: RELEASE,
      outcome: "started",
      failure: null,
      finishedAt: null,
    });
    expect(result.value.startedAt).toBeInstanceOf(Date);
  });

  it.each(["multispeq", "generic", "mobile"] as const)(
    "refuses a %s, a family JII publishes no firmware for, with a reason code",
    async (deviceType) => {
      const device = await testApp.createIotDevice({ createdBy: userId, deviceType });

      const result = await useCase.execute({ deviceId: device.id, ...RELEASE }, userId);

      assertFailure(result);
      expect(result.error.code).toBe("NO_FIRMWARE_FOR_FAMILY");
      expect(result.error.statusCode).toBe(StatusCodes.BAD_REQUEST);
      expect(result.error.details).toEqual({ family: deviceType });
      const rows = await testApp.database
        .select()
        .from(deviceActions)
        .where(eq(deviceActions.deviceId, device.id));
      expect(rows).toHaveLength(0);
    },
  );

  it("refuses a device that does not exist", async () => {
    const result = await useCase.execute(
      { deviceId: "00000000-0000-4000-8000-000000000000", ...RELEASE },
      userId,
    );

    assertFailure(result);
    expect(result.error.statusCode).toBe(StatusCodes.NOT_FOUND);
  });
});
