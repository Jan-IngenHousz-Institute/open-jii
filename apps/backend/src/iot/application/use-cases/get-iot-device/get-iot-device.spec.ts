import { faker } from "@faker-js/faker";

import { eq, iotDevices } from "@repo/database";

import { AwsAdapter } from "../../../../common/modules/aws/aws.adapter";
import {
  AppError,
  assertFailure,
  assertSuccess,
  failure,
  success,
} from "../../../../common/utils/fp-utils";
import { TestHarness } from "../../../../test/test-harness";
import { zCredentialsWrite } from "../../../core/models/iot-device-action.model";
import { ExperimentDeviceRepository } from "../../../core/repositories/experiment-device.repository";
import { IotDeviceActionRepository } from "../../../core/repositories/iot-device-action.repository";
import { GetIotDeviceUseCase } from "./get-iot-device";

describe("GetIotDeviceUseCase", () => {
  const testApp = TestHarness.App;
  let useCase: GetIotDeviceUseCase;
  let awsAdapter: AwsAdapter;
  let userId: string;

  beforeAll(async () => {
    await testApp.setup();
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    userId = await testApp.createTestUser({ name: "Owner" });
    useCase = testApp.module.get(GetIotDeviceUseCase);
    awsAdapter = testApp.module.get(AwsAdapter);
    vi.spyOn(awsAdapter, "searchThingsConnectivity").mockResolvedValue(success(new Map()));
  });

  afterEach(() => {
    vi.restoreAllMocks();
    testApp.afterEach();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  it("returns the owner's device", async () => {
    const device = await testApp.createIotDevice({ createdBy: userId });

    const result = await useCase.execute(device.id, userId);

    assertSuccess(result);
    expect(result.value.id).toBe(device.id);
    expect(result.value.serialNumber).toBe(device.serialNumber);
    expect(result.value.connectivity).toBeNull();
  });

  it("carries the device's fleet-index connectivity", async () => {
    const device = await testApp.createIotDevice({ createdBy: userId });
    vi.spyOn(awsAdapter, "searchThingsConnectivity").mockResolvedValue(
      success(
        new Map([
          [device.thingName, { thingName: device.thingName, connected: false, lastSeenAt: null }],
        ]),
      ),
    );

    const result = await useCase.execute(device.id, userId);

    assertSuccess(result);
    expect(result.value.connectivity).toEqual({ connected: false, lastSeenAt: null });
  });

  it("degrades to null connectivity when the fleet index is unavailable", async () => {
    const device = await testApp.createIotDevice({ createdBy: userId });
    vi.spyOn(awsAdapter, "searchThingsConnectivity").mockResolvedValue(
      failure(AppError.internal("index down")),
    );

    const result = await useCase.execute(device.id, userId);

    assertSuccess(result);
    expect(result.value.connectivity).toBeNull();
  });

  describe("credentialsNotOnUnit", () => {
    const startWrite = async (deviceId: string, certificateId = "cert-bench") => {
      const started = await testApp.module.get(IotDeviceActionRepository).startCredentialsWrite({
        deviceId,
        performedBy: userId,
        written: { thingName: "ambyte_1", experimentId: faker.string.uuid(), certificateId },
      });
      assertSuccess(started);
      return started.value.id;
    };

    const finishWrite = async (writeId: string, outcome: "succeeded" | "failed") => {
      const failure =
        outcome === "failed"
          ? { step: "write", code: "FLASH_WRITE_FAILED" as const, values: {} }
          : null;
      const finished = await testApp.module
        .get(IotDeviceActionRepository)
        .finish(writeId, { outcome, failure }, zCredentialsWrite);
      assertSuccess(finished);
    };

    const isMarked = async (deviceId: string) => {
      const result = await useCase.execute(deviceId, userId);
      assertSuccess(result);
      return result.value.credentialsNotOnUnit;
    };

    it("is false for a device given credentials by download, which has no credentials write", async () => {
      const device = await testApp.createIotDevice({ createdBy: userId, status: "active" });

      expect(await isMarked(device.id)).toBe(false);
    });

    const benchAmbyte = () =>
      testApp.createIotDevice({
        createdBy: userId,
        deviceType: "ambyte",
        status: "active",
        certificateId: "cert-bench",
      });

    it("is true while the latest write is pending or failed, and false once one succeeds", async () => {
      const device = await benchAmbyte();

      const first = await startWrite(device.id);
      expect(await isMarked(device.id)).toBe(true);

      await finishWrite(first, "failed");
      expect(await isMarked(device.id)).toBe(true);

      await finishWrite(await startWrite(device.id), "succeeded");
      expect(await isMarked(device.id)).toBe(false);
    });

    it("is false once credentials downloaded since replaced the certificate a failed write carried", async () => {
      const device = await benchAmbyte();
      await finishWrite(await startWrite(device.id), "failed");

      await testApp.database
        .update(iotDevices)
        .set({ certificateId: "cert-downloaded" })
        .where(eq(iotDevices.id, device.id));

      expect(await isMarked(device.id)).toBe(false);
    });
  });

  it("returns 404 for a missing device", async () => {
    const result = await useCase.execute(faker.string.uuid(), userId);

    assertFailure(result);
    expect(result.error.statusCode).toBe(404);
  });

  // Non-owner access is denied by the @CanAccess guard (device/read), covered in
  // authorization.service.spec + the controller spec — not by the use-case.

  it("fails when the binding count cannot be read, rather than guessing zero", async () => {
    const device = await testApp.createIotDevice({ createdBy: userId });
    vi.spyOn(
      testApp.module.get(ExperimentDeviceRepository),
      "countByDevices",
    ).mockResolvedValueOnce(failure(AppError.internal("db down")));

    assertFailure(await useCase.execute(device.id, userId));
  });
});
