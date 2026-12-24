import { experimentDataOutbox } from "@repo/database";

import { AwsAdapter } from "../../../../common/modules/aws/aws.adapter";
import { AppError, assertFailure, assertSuccess } from "../../../../common/utils/fp-utils";
import { ExperimentDataOutboxWorker } from "../../../../experiments/application/services/experiment-data-outbox.worker";
import { ExperimentDataOutboxRepository } from "../../../../experiments/core/repositories/experiment-data-outbox.repository";
import { TestHarness } from "../../../../test/test-harness";
import { makeAwsUnreachable } from "../../../../test/unreachable-aws";
import { IotDeviceRepository } from "../../../core/repositories/iot-device.repository";
import { RegisterIotDeviceUseCase } from "./register-iot-device";

describe("RegisterIotDeviceUseCase", () => {
  const testApp = TestHarness.App;
  let useCase: RegisterIotDeviceUseCase;
  let repo: IotDeviceRepository;
  let awsAdapter: AwsAdapter;
  let userId: string;

  const body = {
    serialNumber: "E8:F6:0A:B1:1D:D4",
    name: "Sensor 1",
    deviceType: "ambyte" as const,
  };

  beforeAll(async () => {
    await testApp.setup();
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    userId = await testApp.createTestUser({ name: "Owner" });
    useCase = testApp.module.get(RegisterIotDeviceUseCase);
    repo = testApp.module.get(IotDeviceRepository);
    awsAdapter = testApp.module.get(AwsAdapter);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    testApp.afterEach();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  it("stores the thing name the device will have, creates no thing and calls no AWS", async () => {
    const awsCalls = makeAwsUnreachable(awsAdapter);

    const result = await useCase.execute(body, userId);

    assertSuccess(result);
    expect(result.value.thingName).toBe("ambyte_E8:F6:0A:B1:1D:D4");
    expect(result.value.thingArn).toBeNull();
    expect(result.value.serialNumber).toBe(body.serialNumber);
    expect(result.value.status).toBe("registered");
    for (const call of awsCalls) {
      expect(call).not.toHaveBeenCalled();
    }
  });

  it("sanitises a serial into the thing name AWS will accept", async () => {
    const result = await useCase.execute({ serialNumber: "GW/7.2", deviceType: "generic" }, userId);

    assertSuccess(result);
    expect(result.value.thingName).toBe("generic_GW-7-2");
  });

  it("is refused with SERIAL_ALREADY_REGISTERED when the same organization holds the serial", async () => {
    assertSuccess(await useCase.execute(body, userId));

    const result = await useCase.execute(body, userId);

    assertFailure(result);
    expect(result.error.statusCode).toBe(409);
    expect(result.error.code).toBe("SERIAL_ALREADY_REGISTERED");
    expect(result.error.details).toEqual({ serialNumber: body.serialNumber });
  });

  it("is refused with SERIAL_ALREADY_REGISTERED when the organization asked for holds the serial", async () => {
    const organizationId = await testApp.createOrganization();
    await testApp.addOrganizationMember(organizationId, userId, "owner");
    assertSuccess(await useCase.execute(body, userId, organizationId));

    const result = await useCase.execute(body, userId, organizationId);

    assertFailure(result);
    expect(result.error.code).toBe("SERIAL_ALREADY_REGISTERED");
  });

  describe("a serial held under another spelling", () => {
    const respelled = { ...body, serialNumber: "e8f60ab11dd4" };

    it("is refused in the same organization, whatever family it was registered as", async () => {
      assertSuccess(await useCase.execute({ ...body, deviceType: "minipar" }, userId));

      const result = await useCase.execute(respelled, userId);

      assertFailure(result);
      expect(result.error.statusCode).toBe(409);
      expect(result.error.code).toBe("SERIAL_ALREADY_REGISTERED");
    });

    it("is refused with SERIAL_IN_OTHER_ORGANIZATION when another organization holds it", async () => {
      const otherId = await testApp.createTestUser({ name: "Rival Lab Owner" });
      await testApp.createIotDevice({ createdBy: otherId, serialNumber: body.serialNumber });

      const result = await useCase.execute(respelled, userId);

      assertFailure(result);
      expect(result.error.code).toBe("SERIAL_IN_OTHER_ORGANIZATION");
      expect(result.error.details).toEqual({ serialNumber: respelled.serialNumber });
    });
  });

  it("refuses an Ambit registered under the same address in the other byte order", async () => {
    assertSuccess(
      await useCase.execute({ serialNumber: "efcdab188534", deviceType: "ambit" }, userId),
    );

    const result = await useCase.execute(
      { serialNumber: "34:85:18:AB:CD:EF", deviceType: "ambit" },
      userId,
    );

    assertFailure(result);
    expect(result.error.code).toBe("SERIAL_ALREADY_REGISTERED");
  });

  describe("a serial another organization holds", () => {
    it("is refused with SERIAL_IN_OTHER_ORGANIZATION, naming nobody", async () => {
      const otherId = await testApp.createTestUser({ name: "Rival Lab Owner" });
      const otherDevice = await testApp.createIotDevice({
        createdBy: otherId,
        serialNumber: body.serialNumber,
      });

      const result = await useCase.execute(body, userId);

      assertFailure(result);
      expect(result.error.statusCode).toBe(409);
      expect(result.error.code).toBe("SERIAL_IN_OTHER_ORGANIZATION");
      expect(result.error.details).toEqual({ serialNumber: body.serialNumber });
      expect(result.error.message).toContain("another organization");
      expect(result.error.message).not.toContain("Rival");
      expect(result.error.message).not.toContain(otherId);
      expect(result.error.message).not.toContain(String(otherDevice.organizationId));
    });

    it("is refused when the caller's own organization is not the one asked for", async () => {
      const organizationId = await testApp.createOrganization();
      await testApp.addOrganizationMember(organizationId, userId, "owner");
      assertSuccess(await useCase.execute(body, userId));

      const result = await useCase.execute(body, userId, organizationId);

      assertFailure(result);
      expect(result.error.code).toBe("SERIAL_IN_OTHER_ORGANIZATION");
    });
  });

  it("keeps no device when the row cannot be written", async () => {
    vi.spyOn(repo, "create").mockRejectedValue(AppError.internal("DB error"));

    const result = await useCase.execute(body, userId);

    assertFailure(result);
    expect(result.error.statusCode).toBe(500);
  });

  describe("the registry's lakehouse copy", () => {
    const owed = () => testApp.database.select().from(experimentDataOutbox);

    it("is owed a registered device in the same transaction, and the worker nudged", async () => {
      const nudge = vi.spyOn(testApp.module.get(ExperimentDataOutboxWorker), "nudge");

      const result = await useCase.execute(body, userId);

      assertSuccess(result);
      expect(await owed()).toEqual([
        expect.objectContaining({
          recordType: "device",
          recordId: result.value.id,
          experimentId: null,
          destination: "lakehouse",
        }),
      ]);
      expect(nudge).toHaveBeenCalledTimes(1);
    });

    it("keeps no device when the copy it owes cannot be written", async () => {
      vi.spyOn(testApp.module.get(ExperimentDataOutboxRepository), "owe").mockRejectedValue(
        new Error("outbox unavailable"),
      );
      const nudge = vi.spyOn(testApp.module.get(ExperimentDataOutboxWorker), "nudge");

      assertFailure(await useCase.execute(body, userId));

      const stored = await repo.findBySerialNumber(body.serialNumber);
      assertSuccess(stored);
      expect(stored.value).toBeNull();
      expect(nudge).not.toHaveBeenCalled();
    });
  });
});
