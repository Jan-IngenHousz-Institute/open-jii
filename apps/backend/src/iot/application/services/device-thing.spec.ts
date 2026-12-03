import { fromPartial } from "@total-typescript/shoehorn";

import { createSecondaryDatabase, eq, iotDevices } from "@repo/database";

import { ErrorCodes } from "../../../common/utils/error-codes";
import { assertFailure, assertSuccess, success } from "../../../common/utils/fp-utils";
import { TestHarness } from "../../../test/test-harness";
import type { AwsPort } from "../../core/ports/aws.port";
import { IotDeviceRepository } from "../../core/repositories/iot-device.repository";
import { DeviceThingService } from "./device-thing";

describe("DeviceThingService", () => {
  const testApp = TestHarness.App;
  const thingName = "ambit_58:CF:79:12:34:56";
  const thingArn = `arn:aws:iot:eu-central-1:000000000000:thing/${thingName}`;
  let device: Awaited<ReturnType<typeof testApp.createIotDevice>>;

  beforeAll(async () => {
    await testApp.setup();
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    const userId = await testApp.createTestUser({ name: "Owner" });
    device = await testApp.createIotDevice({ createdBy: userId, thingName, thingArn: null });
  });

  afterEach(() => {
    testApp.afterEach();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  it("reports a failed ARN write and can retry provisioning the same thing", async () => {
    const { database, close } = createSecondaryDatabase();
    await close();
    const aws = fromPartial<AwsPort>({
      createThing: () => Promise.resolve(success({ thingName, thingArn })),
    });

    const result = await new DeviceThingService(aws, new IotDeviceRepository(database)).ensureThing(
      device,
    );

    assertFailure(result);
    expect(result.error.statusCode).toBe(500);
    const repository = testApp.module.get(IotDeviceRepository);
    const stored = await repository.findById(device.id);
    assertSuccess(stored);
    expect(stored.value).toMatchObject({ thingArn: null, status: "registered" });

    const retry = await new DeviceThingService(aws, repository).ensureThing(device);
    assertSuccess(retry);
    expect(retry.value).toMatchObject({ id: device.id, thingName, thingArn });
  });

  it("returns not found when the registry row disappears before the ARN write", async () => {
    const aws = fromPartial<AwsPort>({
      createThing: async () => {
        await testApp.database.delete(iotDevices).where(eq(iotDevices.id, device.id));
        return success({ thingName, thingArn });
      },
    });
    const repository = testApp.module.get(IotDeviceRepository);

    const result = await new DeviceThingService(aws, repository).ensureThing(device);

    assertFailure(result);
    expect(result.error).toMatchObject({ statusCode: 404, code: ErrorCodes.IOT_DEVICE_NOT_FOUND });
    const stored = await repository.findById(device.id);
    assertSuccess(stored);
    expect(stored.value).toBeNull();
  });
});
