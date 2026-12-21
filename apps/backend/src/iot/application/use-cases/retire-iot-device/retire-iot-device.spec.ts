import { experimentDataOutbox } from "@repo/database";

import { AwsAdapter } from "../../../../common/modules/aws/aws.adapter";
import {
  AppError,
  assertFailure,
  assertSuccess,
  failure,
  success,
} from "../../../../common/utils/fp-utils";
import { ExperimentDataOutboxWorker } from "../../../../experiments/application/services/experiment-data-outbox.worker";
import { ExperimentDataOutboxRepository } from "../../../../experiments/core/repositories/experiment-data-outbox.repository";
import { TestHarness } from "../../../../test/test-harness";
import { makeAwsUnreachable } from "../../../../test/unreachable-aws";
import { IotDeviceRepository } from "../../../core/repositories/iot-device.repository";
import { RetireIotDeviceUseCase } from "./retire-iot-device";

describe("RetireIotDeviceUseCase", () => {
  const testApp = TestHarness.App;
  let useCase: RetireIotDeviceUseCase;
  let repo: IotDeviceRepository;
  let awsAdapter: AwsAdapter;
  let userId: string;

  beforeAll(async () => {
    await testApp.setup();
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    userId = await testApp.createTestUser({ name: "Owner" });
    useCase = testApp.module.get(RetireIotDeviceUseCase);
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

  it("revokes the certificate, detaches it, and keeps the row as retired", async () => {
    const certArn = "arn:aws:iot:eu-central-1:000000000000:cert/cert-1";
    const revoke = vi
      .spyOn(awsAdapter, "setCertificateStatus")
      .mockResolvedValue(success(undefined));
    vi.spyOn(awsAdapter, "listThingPrincipals").mockResolvedValue(success([certArn]));
    const detach = vi
      .spyOn(awsAdapter, "detachThingPrincipal")
      .mockResolvedValue(success(undefined));
    const device = await testApp.createIotDevice({
      createdBy: userId,
      status: "active",
      certificateId: "cert-1",
      certificateArn: certArn,
    });

    const result = await useCase.execute(device.id, userId);

    assertSuccess(result);
    expect(result.value.status).toBe("retired");
    expect(result.value.certificateId).toBeNull();
    expect(revoke).toHaveBeenCalledWith("cert-1", "REVOKED");
    expect(detach).toHaveBeenCalledWith(device.thingName, certArn);
    const stored = await repo.findById(device.id);
    assertSuccess(stored);
    expect(stored.value?.status).toBe("retired");
  });

  it("retires a device that never held a certificate without revoking anything", async () => {
    const revoke = vi.spyOn(awsAdapter, "setCertificateStatus");
    vi.spyOn(awsAdapter, "listThingPrincipals").mockResolvedValue(success([]));
    const device = await testApp.createIotDevice({ createdBy: userId, status: "registered" });

    const result = await useCase.execute(device.id, userId);

    assertSuccess(result);
    expect(result.value.status).toBe("retired");
    expect(revoke).not.toHaveBeenCalled();
  });

  it("retires a device whose thing was never created with no AWS call at all", async () => {
    const awsCalls = makeAwsUnreachable(awsAdapter);
    const device = await testApp.createIotDevice({
      createdBy: userId,
      deviceType: "ambit",
      thingArn: null,
    });

    const result = await useCase.execute(device.id, userId);

    assertSuccess(result);
    expect(result.value.status).toBe("retired");
    for (const call of awsCalls) {
      expect(call).not.toHaveBeenCalled();
    }
  });

  it("cuts a phone off by detaching its identity, since it holds no certificate", async () => {
    const identity = "eu-central-1:cognito-identity-1";
    const revoke = vi.spyOn(awsAdapter, "setCertificateStatus");
    vi.spyOn(awsAdapter, "listThingPrincipals").mockResolvedValue(success([identity]));
    const detach = vi
      .spyOn(awsAdapter, "detachThingPrincipal")
      .mockResolvedValue(success(undefined));
    const phone = await testApp.createIotDevice({
      createdBy: userId,
      deviceType: "mobile",
      status: "active",
    });

    const result = await useCase.execute(phone.id, userId);

    assertSuccess(result);
    expect(result.value.status).toBe("retired");
    expect(revoke).not.toHaveBeenCalled();
    expect(detach).toHaveBeenCalledWith(phone.thingName, identity);
  });

  it("refuses a device that is already retired", async () => {
    const device = await testApp.createIotDevice({ createdBy: userId, status: "retired" });

    assertFailure(await useCase.execute(device.id, userId));
  });

  it("leaves the device in service when the certificate cannot be revoked", async () => {
    vi.spyOn(awsAdapter, "setCertificateStatus").mockResolvedValue(
      failure(AppError.internal("aws down")),
    );
    const device = await testApp.createIotDevice({
      createdBy: userId,
      status: "active",
      certificateId: "cert-2",
      certificateArn: "arn:aws:iot:eu-central-1:000000000000:cert/cert-2",
    });

    assertFailure(await useCase.execute(device.id, userId));
    const stored = await repo.findById(device.id);
    assertSuccess(stored);
    expect(stored.value?.status).toBe("active");
    expect(stored.value?.certificateId).toBe("cert-2");
  });

  it("reports a device that does not exist", async () => {
    assertFailure(await useCase.execute("11111111-1111-4111-8111-111111111111", userId));
  });

  it("stops before persisting when the principals cannot be listed", async () => {
    vi.spyOn(awsAdapter, "listThingPrincipals").mockResolvedValue(
      failure(AppError.internal("aws down")),
    );
    const device = await testApp.createIotDevice({ createdBy: userId, status: "registered" });

    assertFailure(await useCase.execute(device.id, userId));
    const stored = await repo.findById(device.id);
    assertSuccess(stored);
    expect(stored.value?.status).toBe("registered");
  });

  it("stops before persisting when a principal cannot be detached", async () => {
    vi.spyOn(awsAdapter, "listThingPrincipals").mockResolvedValue(success(["principal-1"]));
    vi.spyOn(awsAdapter, "detachThingPrincipal").mockResolvedValue(
      failure(AppError.internal("aws down")),
    );
    const device = await testApp.createIotDevice({ createdBy: userId, status: "registered" });

    assertFailure(await useCase.execute(device.id, userId));
    const stored = await repo.findById(device.id);
    assertSuccess(stored);
    expect(stored.value?.status).toBe("registered");
  });

  it("reports a row that vanished between the read and the write", async () => {
    vi.spyOn(awsAdapter, "listThingPrincipals").mockResolvedValue(success([]));
    vi.spyOn(repo, "update").mockResolvedValue(null);
    const device = await testApp.createIotDevice({ createdBy: userId, status: "registered" });

    assertFailure(await useCase.execute(device.id, userId));
  });

  describe("the registry's lakehouse copy", () => {
    const owed = () => testApp.database.select().from(experimentDataOutbox);

    it("is owed the retirement in the same transaction, and the worker nudged", async () => {
      vi.spyOn(awsAdapter, "listThingPrincipals").mockResolvedValue(success([]));
      const nudge = vi.spyOn(testApp.module.get(ExperimentDataOutboxWorker), "nudge");
      const device = await testApp.createIotDevice({ createdBy: userId, status: "registered" });

      assertSuccess(await useCase.execute(device.id, userId));

      expect(await owed()).toEqual([
        expect.objectContaining({
          recordType: "device",
          recordId: device.id,
          experimentId: null,
          destination: "lakehouse",
        }),
      ]);
      expect(nudge).toHaveBeenCalledTimes(1);
    });

    it("keeps the device in service when the copy it owes cannot be written", async () => {
      vi.spyOn(awsAdapter, "listThingPrincipals").mockResolvedValue(success([]));
      vi.spyOn(testApp.module.get(ExperimentDataOutboxRepository), "owe").mockRejectedValue(
        new Error("outbox unavailable"),
      );
      const nudge = vi.spyOn(testApp.module.get(ExperimentDataOutboxWorker), "nudge");
      const device = await testApp.createIotDevice({ createdBy: userId, status: "registered" });

      assertFailure(await useCase.execute(device.id, userId));

      const stored = await repo.findById(device.id);
      assertSuccess(stored);
      expect(stored.value?.status).toBe("registered");
      expect(nudge).not.toHaveBeenCalled();
    });
  });
});
