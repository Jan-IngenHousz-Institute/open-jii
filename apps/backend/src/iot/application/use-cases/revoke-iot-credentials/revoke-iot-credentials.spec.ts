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
import { RevokeIotCredentialsUseCase } from "./revoke-iot-credentials";

describe("RevokeIotCredentialsUseCase", () => {
  const testApp = TestHarness.App;
  let useCase: RevokeIotCredentialsUseCase;
  let repo: IotDeviceRepository;
  let awsAdapter: AwsAdapter;
  let userId: string;
  let seq = 0;

  beforeAll(async () => {
    await testApp.setup();
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    userId = await testApp.createTestUser({ name: "Owner" });
    useCase = testApp.module.get(RevokeIotCredentialsUseCase);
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

  const createDevice = async (withCert: boolean) => {
    seq++;
    const created = await repo.transaction((tx) =>
      repo.create(
        tx,
        {
          thingName: `ambyte_revoke_${seq}`,
          thingArn: `arn:aws:iot:eu-central-1:000000000000:thing/ambyte_revoke_${seq}`,
          serialNumber: `SN-REVOKE-${seq}`,
          name: null,
          deviceType: "ambyte",
        },
        userId,
      ),
    );
    assertSuccess(created);
    const device = created.value;
    if (withCert) {
      await repo.transaction((tx) =>
        repo.update(tx, device.id, {
          status: "active",
          certificateId: "cert-abc",
          certificateArn: "arn:aws:iot:eu-central-1:000000000000:cert/cert-abc",
        }),
      );
    }
    return device;
  };

  it("revokes the certificate and clears the cert columns", async () => {
    const revokeSpy = vi
      .spyOn(awsAdapter, "setCertificateStatus")
      .mockResolvedValue(success(undefined));
    vi.spyOn(awsAdapter, "detachThingPrincipal").mockResolvedValue(success(undefined));
    const device = await createDevice(true);

    const result = await useCase.execute(device.id, userId);

    assertSuccess(result);
    expect(result.value.status).toBe("revoked");
    expect(result.value.certificateId).toBeNull();
    expect(result.value.certificateArn).toBeNull();
    expect(revokeSpy).toHaveBeenCalledWith("cert-abc", "REVOKED");
  });

  it("rejects revoking a device without a certificate", async () => {
    const device = await createDevice(false);

    const result = await useCase.execute(device.id, userId);

    assertFailure(result);
    expect(result.error.statusCode).toBe(400);
  });

  it("refuses a device whose thing was never created with no AWS call", async () => {
    const awsCalls = makeAwsUnreachable(awsAdapter);
    const device = await testApp.createIotDevice({
      createdBy: userId,
      deviceType: "ambyte",
      thingArn: null,
    });

    const result = await useCase.execute(device.id, userId);

    assertFailure(result);
    expect(result.error.code).toBe("IOT_CREDENTIALS_INVALID_STATE");
    for (const call of awsCalls) {
      expect(call).not.toHaveBeenCalled();
    }
  });

  it("returns not found for an unknown device", async () => {
    const result = await useCase.execute("11111111-1111-4111-8111-111111111111", userId);

    assertFailure(result);
    expect(result.error.statusCode).toBe(404);
  });

  it("propagates a repository lookup failure", async () => {
    vi.spyOn(repo, "findById").mockResolvedValue(failure(AppError.internal("db unavailable")));

    const result = await useCase.execute("11111111-1111-4111-8111-111111111111", userId);

    assertFailure(result);
    expect(result.error.message).toBe("db unavailable");
  });

  it("propagates the failure and keeps the device active when revocation fails", async () => {
    vi.spyOn(awsAdapter, "setCertificateStatus").mockResolvedValue(
      failure(AppError.internal("revoke failed")),
    );
    const device = await createDevice(true);

    const result = await useCase.execute(device.id, userId);

    assertFailure(result);
    expect(result.error.message).toBe("revoke failed");

    const stored = await repo.findById(device.id);
    assertSuccess(stored);
    expect(stored.value?.status).toBe("active");
    expect(stored.value?.certificateId).toBe("cert-abc");
  });

  it("still revokes when detaching the old principal fails", async () => {
    vi.spyOn(awsAdapter, "setCertificateStatus").mockResolvedValue(success(undefined));
    vi.spyOn(awsAdapter, "detachThingPrincipal").mockResolvedValue(
      failure(AppError.internal("detach failed")),
    );
    const device = await createDevice(true);

    const result = await useCase.execute(device.id, userId);

    assertSuccess(result);
    expect(result.value.status).toBe("revoked");
    expect(result.value.certificateId).toBeNull();
  });

  it("returns the persistence failure when the update fails", async () => {
    vi.spyOn(awsAdapter, "setCertificateStatus").mockResolvedValue(success(undefined));
    vi.spyOn(awsAdapter, "detachThingPrincipal").mockResolvedValue(success(undefined));
    const device = await createDevice(true);
    vi.spyOn(repo, "update").mockRejectedValue(AppError.internal("write failed"));

    const result = await useCase.execute(device.id, userId);

    assertFailure(result);
    expect(result.error.message).toBe("write failed");
  });

  it("fails with an internal error when the update matches no row", async () => {
    vi.spyOn(awsAdapter, "setCertificateStatus").mockResolvedValue(success(undefined));
    vi.spyOn(awsAdapter, "detachThingPrincipal").mockResolvedValue(success(undefined));
    const device = await createDevice(true);
    vi.spyOn(repo, "update").mockResolvedValue(null);

    const result = await useCase.execute(device.id, userId);

    assertFailure(result);
    expect(result.error.statusCode).toBe(500);
  });

  describe("the registry's lakehouse copy", () => {
    const owed = () => testApp.database.select().from(experimentDataOutbox);

    beforeEach(() => {
      vi.spyOn(awsAdapter, "setCertificateStatus").mockResolvedValue(success(undefined));
      vi.spyOn(awsAdapter, "detachThingPrincipal").mockResolvedValue(success(undefined));
    });

    it("is owed the revocation in the same transaction, and the worker nudged", async () => {
      const nudge = vi.spyOn(testApp.module.get(ExperimentDataOutboxWorker), "nudge");
      const device = await createDevice(true);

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

    it("keeps the device active when the copy it owes cannot be written", async () => {
      vi.spyOn(testApp.module.get(ExperimentDataOutboxRepository), "owe").mockRejectedValue(
        new Error("outbox unavailable"),
      );
      const nudge = vi.spyOn(testApp.module.get(ExperimentDataOutboxWorker), "nudge");
      const device = await createDevice(true);

      assertFailure(await useCase.execute(device.id, userId));

      const stored = await repo.findById(device.id);
      assertSuccess(stored);
      expect(stored.value?.status).toBe("active");
      expect(nudge).not.toHaveBeenCalled();
    });
  });
});
