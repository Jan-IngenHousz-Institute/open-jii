import { fromPartial } from "@total-typescript/shoehorn";

import { createSecondaryDatabase, sql } from "@repo/database";

import { AwsAdapter } from "../../../common/modules/aws/aws.adapter.ts";
import { ErrorCodes } from "../../../common/utils/error-codes";
import { assertFailure, assertSuccess, success } from "../../../common/utils/fp-utils";
import { TestHarness } from "../../../test/test-harness";
import type { AwsPort } from "../../core/ports/aws.port";
import { IotDeviceRepository } from "../../core/repositories/iot-device.repository";
import { DeleteIotDeviceUseCase } from "../use-cases/delete-iot-device/delete-iot-device.ts";
import { DeviceThingService } from "./device-thing";

describe("DeviceThingService", () => {
  const testApp = TestHarness.App;
  const thingName = "ambit_58:CF:79:12:34:56";
  const thingArn = `arn:aws:iot:eu-central-1:000000000000:thing/${thingName}`;
  let userId: string;
  let device: Awaited<ReturnType<typeof testApp.createIotDevice>>;

  beforeAll(async () => {
    await testApp.setup();
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    userId = await testApp.createTestUser({ name: "Owner" });
    device = await testApp.createIotDevice({ createdBy: userId, thingName, thingArn: null });
  });

  afterEach(() => {
    testApp.afterEach();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  it("reports a failed ARN write and can retry provisioning the same thing", async () => {
    const aws = fromPartial<AwsPort>({
      // PostgreSQL rejects NUL bytes in text values after AWS has returned success.
      createThing: vi
        .fn<AwsPort["createThing"]>()
        .mockResolvedValueOnce(success({ thingName, thingArn: "\u0000" }))
        .mockResolvedValue(success({ thingName, thingArn })),
    });

    const repository = testApp.module.get(IotDeviceRepository);
    const service = new DeviceThingService(aws, repository);
    const result = await service.ensureThing(device);

    assertFailure(result);
    expect(result.error.statusCode).toBe(500);
    const stored = await repository.findById(device.id);
    assertSuccess(stored);
    expect(stored.value).toMatchObject({ thingArn: null, status: "registered" });

    const retry = await service.ensureThing(device);
    assertSuccess(retry);
    expect(retry.value).toMatchObject({ id: device.id, thingName, thingArn });
  });

  it("removes the Thing when deletion overlaps first provisioning", async () => {
    const things = new Set<string>();
    const aws = testApp.module.get(AwsAdapter);
    vi.spyOn(aws, "listThingPrincipals").mockResolvedValue(success([]));
    vi.spyOn(aws, "deleteThing").mockImplementation((name) => {
      things.delete(name);
      return Promise.resolve(success(undefined));
    });

    const provisioningDb = createSecondaryDatabase();
    const observer = createSecondaryDatabase();
    try {
      const [{ pid }] = await testApp.database.execute<{ pid: number }>(
        sql`select pg_backend_pid() as pid`,
      );
      let markCreated!: () => void;
      let finishCreate!: () => void;
      const created = new Promise<void>((resolve) => {
        markCreated = resolve;
      });
      const creating = new Promise<void>((resolve) => {
        finishCreate = resolve;
      });
      vi.spyOn(aws, "createThing").mockImplementation(async ({ thingName }) => {
        things.add(thingName);
        markCreated();
        await creating;
        return success({ thingName, thingArn });
      });

      const service = new DeviceThingService(aws, new IotDeviceRepository(provisioningDb.database));
      const provision = service.ensureThing(device);
      await Promise.race([created, provision]);
      expect(things.has(thingName)).toBe(true);

      let deletionFinished = false;
      const deletion = testApp.module
        .get(DeleteIotDeviceUseCase)
        .execute(device.id, userId)
        .finally(() => {
          deletionFinished = true;
        });
      try {
        // Keep the AWS response pending until deletion finishes or waits on provisioning.
        await vi.waitFor(async () => {
          if (deletionFinished) return;
          const [row] = await observer.database.execute<{ blocked: boolean }>(
            sql`select cardinality(pg_blocking_pids(${Number(pid)})) > 0 as blocked`,
          );
          expect(row.blocked).toBe(true);
        });
      } finally {
        finishCreate();
        await Promise.all([provision, deletion]);
      }

      assertSuccess(await deletion);
      const stored = await testApp.module.get(IotDeviceRepository).findById(device.id);
      assertSuccess(stored);
      expect(stored.value).toBeNull();
      expect(things.size).toBe(0);
      assertSuccess(await provision);
    } finally {
      await Promise.all([provisioningDb.close(), observer.close()]);
    }
  });

  it("returns not found without creating a Thing when deletion wins", async () => {
    const createThing = vi.spyOn(testApp.module.get(AwsAdapter), "createThing");
    const deletion = await testApp.module.get(DeleteIotDeviceUseCase).execute(device.id, userId);
    assertSuccess(deletion);

    const result = await testApp.module.get(DeviceThingService).ensureThing(device);

    assertFailure(result);
    expect(result.error).toMatchObject({ statusCode: 404, code: ErrorCodes.IOT_DEVICE_NOT_FOUND });
    expect(createThing).not.toHaveBeenCalled();
  });
});
