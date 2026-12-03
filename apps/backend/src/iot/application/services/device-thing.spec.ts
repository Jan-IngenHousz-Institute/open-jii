import {
  AddThingToThingGroupCommand,
  CreateThingCommand,
  DeleteThingCommand,
  IoTClient,
  ListThingPrincipalsCommand,
  ResourceNotFoundException,
} from "@aws-sdk/client-iot";
import type {
  CreateThingCommandInput,
  DeleteThingCommandInput,
  ListThingPrincipalsCommandInput,
} from "@aws-sdk/client-iot";
import { mockClient } from "aws-sdk-client-mock";

import { createSecondaryDatabase, sql } from "@repo/database";

import { AwsAdapter } from "../../../common/modules/aws/aws.adapter.ts";
import { ErrorCodes } from "../../../common/utils/error-codes.ts";
import { assertFailure, assertSuccess } from "../../../common/utils/fp-utils.ts";
import { ExperimentDataOutboxRepository } from "../../../experiments/core/repositories/experiment-data-outbox.repository.ts";
import { TestHarness } from "../../../test/test-harness.ts";
import { IotDeviceRepository } from "../../core/repositories/iot-device.repository.ts";
import { DeleteIotDeviceUseCase } from "../use-cases/delete-iot-device/delete-iot-device.ts";
import { EnsureConnectedDeviceUseCase } from "../use-cases/ensure-connected-device/ensure-connected-device.ts";
import { RegisterIotDeviceUseCase } from "../use-cases/register-iot-device/register-iot-device.ts";
import { DeviceThingService } from "./device-thing.ts";

const mockIotClient = () => mockClient(IoTClient);

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((complete) => {
    resolve = complete;
  });
  return { promise, resolve };
}

describe("AWS Thing lifecycle", () => {
  const testApp = TestHarness.App;
  const serialNumber = "58:CF:79:12:34:56";
  const family = "ambit";
  const thingName = `${family}_${serialNumber}`;
  const thingArn = `arn:aws:iot:eu-central-1:000000000000:thing/${thingName}`;
  const things = new Map<string, string>();
  let iot: ReturnType<typeof mockIotClient>;
  let userId: string;
  let repo: IotDeviceRepository;
  let deletion: DeleteIotDeviceUseCase;
  let provisioning: DeviceThingService;

  beforeAll(async () => {
    await testApp.setup();
    iot = mockIotClient();
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    userId = await testApp.createTestUser({ name: "Owner" });
    repo = testApp.module.get(IotDeviceRepository);
    deletion = testApp.module.get(DeleteIotDeviceUseCase);
    provisioning = testApp.module.get(DeviceThingService);
    things.clear();
    iot.reset();
    iot.on(CreateThingCommand).callsFake(({ thingName: name }: CreateThingCommandInput) => {
      if (!name) throw new Error("Missing Thing name");
      things.set(name, thingArn);
      return { thingName: name, thingArn };
    });
    iot.on(AddThingToThingGroupCommand).resolves({});
    iot
      .on(ListThingPrincipalsCommand)
      .callsFake(({ thingName: name }: ListThingPrincipalsCommandInput) => {
        if (!name || !things.has(name)) {
          throw new ResourceNotFoundException({ $metadata: {}, message: "Thing missing" });
        }
        return { principals: [] };
      });
    iot.on(DeleteThingCommand).callsFake(({ thingName: name }: DeleteThingCommandInput) => {
      if (!name || !things.delete(name)) {
        throw new ResourceNotFoundException({ $metadata: {}, message: "Thing missing" });
      }
      return {};
    });
  });

  afterEach(() => {
    testApp.afterEach();
  });

  afterAll(async () => {
    iot.restore();
    await testApp.teardown();
  });

  const registeredDevice = async () => {
    const result = await testApp.module
      .get(EnsureConnectedDeviceUseCase)
      .execute({ family, serialNumber }, userId);
    assertSuccess(result);
    if (!result.value.device) {
      throw new Error("Expected the owner to receive their device");
    }
    return result.value.device;
  };

  const expectRemoved = async (id: string) => {
    expect(await repo.findById(id)).toMatchObject({ value: null });
    expect(things.size).toBe(0);
  };

  it("keeps the database available during provisioning and lets deletion retry after it", async () => {
    const device = await registeredDevice();
    const provisionDb = createSecondaryDatabase();
    const service = new DeviceThingService(
      testApp.module.get(AwsAdapter),
      new IotDeviceRepository(provisionDb.database),
    );
    const started = deferred();
    const finish = deferred();
    iot.on(AddThingToThingGroupCommand).callsFake(async () => {
      started.resolve();
      await finish.promise;
      return {};
    });

    const provision = service.ensureThing(device);
    try {
      await Promise.race([started.promise, provision]);
      expect(things.get(thingName)).toBe(thingArn);

      let queryFinished = false;
      const unrelatedQuery = provisionDb.database.execute(sql`select 1`).then(() => {
        queryFinished = true;
      });
      try {
        await vi.waitFor(() => expect(queryFinished).toBe(true));
      } catch (error) {
        finish.resolve();
        throw error;
      } finally {
        await unrelatedQuery;
      }

      const overlappingDelete = await deletion.execute(device.id, userId);
      assertFailure(overlappingDelete);
      expect(overlappingDelete.error).toMatchObject({
        statusCode: 409,
        code: ErrorCodes.IOT_DEVICE_OPERATION_IN_PROGRESS,
      });
      expect(await repo.findById(device.id)).toMatchObject({ value: { thingArn: null } });
      expect(things.get(thingName)).toBe(thingArn);
    } finally {
      finish.resolve();
      await provision;
      await provisionDb.close();
    }

    assertSuccess(await provision);
    expect(await repo.findById(device.id)).toMatchObject({ value: { thingArn } });
    assertSuccess(await deletion.execute(device.id, userId));
    await expectRemoved(device.id);
  });

  it("blocks provisioning once deletion claims a partially created Thing", async () => {
    const device = await registeredDevice();
    iot.on(AddThingToThingGroupCommand).rejectsOnce(new Error("Group add failed"));
    assertFailure(await provisioning.ensureThing(device));
    expect(things.get(thingName)).toBe(thingArn);

    const started = deferred();
    const finish = deferred();
    iot.on(ListThingPrincipalsCommand).callsFake(async () => {
      started.resolve();
      await finish.promise;
      return { principals: [] };
    });
    const removing = deletion.execute(device.id, userId);
    try {
      await Promise.race([started.promise, removing]);
      const overlappingProvision = await provisioning.ensureThing(device);
      assertFailure(overlappingProvision);
      expect(overlappingProvision.error.code).toBe(ErrorCodes.IOT_DEVICE_OPERATION_IN_PROGRESS);
      const competingCertificate = await repo.transaction((tx) =>
        repo.saveCertificate(tx, device.id, {
          certificateId: "new-certificate",
          certificateArn: "arn:aws:iot:eu-central-1:000000000000:cert/new-certificate",
        }),
      );
      assertFailure(competingCertificate);
      expect(competingCertificate.error.code).toBe(ErrorCodes.IOT_DEVICE_OPERATION_IN_PROGRESS);
    } finally {
      finish.resolve();
      await removing;
    }

    assertSuccess(await removing);
    expect(iot.commandCalls(CreateThingCommand)).toHaveLength(1);
    await expectRemoved(device.id);
  });

  it("can delete by name after the ARN write fails", async () => {
    const device = await registeredDevice();
    iot.on(CreateThingCommand).callsFakeOnce(() => {
      things.set(thingName, thingArn);
      // PostgreSQL rejects NUL bytes in text values after AWS returns success.
      return { thingName, thingArn: "\u0000" };
    });

    const failed = await provisioning.ensureThing(device);
    assertFailure(failed);
    expect(failed.error.statusCode).toBe(500);
    expect(await repo.findById(device.id)).toMatchObject({ value: { thingArn: null } });
    expect(things.get(thingName)).toBe(thingArn);

    assertSuccess(await deletion.execute(device.id, userId));
    await expectRemoved(device.id);
  });

  it("reuses the same Thing when provisioning retries after group attachment fails", async () => {
    const device = await registeredDevice();
    iot.on(AddThingToThingGroupCommand).rejectsOnce(new Error("Group add failed"));

    assertFailure(await provisioning.ensureThing(device));
    expect(things.get(thingName)).toBe(thingArn);
    assertSuccess(await provisioning.ensureThing(device));

    expect(await repo.findById(device.id)).toMatchObject({ value: { thingArn } });
    expect([...things.entries()]).toEqual([[thingName, thingArn]]);
  });

  it("retries the row deletion after AWS cleanup has already succeeded", async () => {
    const device = await registeredDevice();
    assertSuccess(await provisioning.ensureThing(device));
    vi.spyOn(testApp.module.get(ExperimentDataOutboxRepository), "owe").mockRejectedValueOnce(
      new Error("Outbox write failed"),
    );

    assertFailure(await deletion.execute(device.id, userId));
    expect(things.size).toBe(0);
    expect(await repo.findById(device.id)).toMatchObject({ value: { thingArn } });
    const retryProvision = await provisioning.ensureThing(device);
    assertFailure(retryProvision);
    expect(retryProvision.error.code).toBe(ErrorCodes.IOT_DEVICE_OPERATION_IN_PROGRESS);

    assertSuccess(await deletion.execute(device.id, userId));
    await expectRemoved(device.id);
  });

  it("deletes an attempted device when AWS never created its Thing", async () => {
    const device = await registeredDevice();
    iot.on(CreateThingCommand).rejectsOnce(new Error("CreateThing rejected"));

    assertFailure(await provisioning.ensureThing(device));
    assertSuccess(await deletion.execute(device.id, userId));
    expect(iot.commandCalls(ListThingPrincipalsCommand)).toHaveLength(1);
    expect(iot.commandCalls(DeleteThingCommand)).toHaveLength(1);
    await expectRemoved(device.id);
  });

  it("returns not found without creating a Thing when offline deletion wins", async () => {
    const device = await registeredDevice();
    assertSuccess(await deletion.execute(device.id, userId));

    const result = await provisioning.ensureThing(device);

    assertFailure(result);
    expect(result.error).toMatchObject({ statusCode: 404, code: ErrorCodes.IOT_DEVICE_NOT_FOUND });
    expect(iot.commandCalls(CreateThingCommand)).toHaveLength(0);
    expect(iot.commandCalls(ListThingPrincipalsCommand)).toHaveLength(0);
    await expectRemoved(device.id);
  });

  it("leaves the connected winner's Thing alone when web registration loses the insert", async () => {
    const registerWeb = testApp.module.get(RegisterIotDeviceUseCase);
    const lookup = new IotDeviceRepository(testApp.database);
    const checked = deferred();
    const resume = deferred();
    vi.spyOn(repo, "findBySerialNumber").mockImplementationOnce(async (serial) => {
      const result = await lookup.findBySerialNumber(serial);
      checked.resolve();
      await resume.promise;
      return result;
    });

    const web = registerWeb.execute({ deviceType: family, serialNumber }, userId);
    const connected = await (async () => {
      try {
        await Promise.race([checked.promise, web]);
        const device = await registeredDevice();
        assertSuccess(await provisioning.ensureThing(device));
        return device;
      } finally {
        resume.resolve();
        await web;
      }
    })();

    const rejected = await web;
    assertFailure(rejected);
    expect(rejected.error.statusCode).toBe(409);
    expect(await repo.findById(connected.id)).toMatchObject({ value: { thingArn } });
    expect(things.get(thingName)).toBe(thingArn);
    expect(iot.commandCalls(CreateThingCommand)).toHaveLength(1);
  });

  it("reuses the web winner's row while its Thing is being provisioned", async () => {
    const started = deferred();
    const finish = deferred();
    iot.on(AddThingToThingGroupCommand).callsFake(async () => {
      started.resolve();
      await finish.promise;
      return {};
    });

    const web = testApp.module
      .get(RegisterIotDeviceUseCase)
      .execute({ deviceType: family, serialNumber }, userId);
    const connected = await (async () => {
      try {
        await Promise.race([started.promise, web]);
        return await registeredDevice();
      } finally {
        finish.resolve();
        await web;
      }
    })();

    const registered = await web;
    assertSuccess(registered);
    expect(registered.value.id).toBe(connected.id);
    expect(await repo.findById(connected.id)).toMatchObject({ value: { thingArn } });
    expect(things.get(thingName)).toBe(thingArn);
    expect(iot.commandCalls(CreateThingCommand)).toHaveLength(1);
  });
});
