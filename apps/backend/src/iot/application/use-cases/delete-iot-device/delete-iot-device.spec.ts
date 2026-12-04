import { faker } from "@faker-js/faker";

import { eq, experimentDataOutbox, iotDevices, notifications } from "@repo/database";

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
import { NotificationRepository } from "../../../../notifications/core/repositories/notification.repository";
import { SharingRepository } from "../../../../sharing/core/repositories/sharing.repository";
import {
  audienceDeliveries,
  audienceNotifications,
  grantResourceAudience,
  heardByAllButTheActor,
  seedResourceAudience,
} from "../../../../test/resource-audience";
import { TestHarness } from "../../../../test/test-harness";
import { IotDeviceRepository } from "../../../core/repositories/iot-device.repository";
import { DeleteIotDeviceUseCase } from "./delete-iot-device";

describe("DeleteIotDeviceUseCase", () => {
  const testApp = TestHarness.App;
  let useCase: DeleteIotDeviceUseCase;
  let awsAdapter: AwsAdapter;
  let repo: IotDeviceRepository;
  let deleteThingSpy: ReturnType<typeof vi.spyOn>;
  let userId: string;

  beforeAll(async () => {
    await testApp.setup();
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    userId = await testApp.createTestUser({ name: "Owner" });
    useCase = testApp.module.get(DeleteIotDeviceUseCase);
    awsAdapter = testApp.module.get(AwsAdapter);
    vi.spyOn(awsAdapter, "describeThing").mockImplementation((name) =>
      Promise.resolve(
        success({
          thingArn: `arn:aws:iot:eu-central-1:000000000000:thing/${name}`,
          attributes: {},
          version: 1,
        }),
      ),
    );
    repo = testApp.module.get(IotDeviceRepository);
    deleteThingSpy = vi.spyOn(awsAdapter, "deleteThing").mockResolvedValue(success(undefined));
    vi.spyOn(awsAdapter, "listThingPrincipals").mockResolvedValue(success([]));
  });

  afterEach(() => {
    vi.restoreAllMocks();
    testApp.afterEach();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  it("deletes the owner's device and its Thing", async () => {
    const device = await testApp.createIotDevice({ createdBy: userId });

    const result = await useCase.execute(device.id, userId);

    assertSuccess(result);
    expect(deleteThingSpy).toHaveBeenCalledWith(device.thingName, 1);

    const rows = await testApp.database
      .select()
      .from(iotDevices)
      .where(eq(iotDevices.id, device.id));
    expect(rows).toHaveLength(0);
  });

  it("deletes a device registered by connection without calling AWS (decision 2)", async () => {
    const listSpy = vi.spyOn(awsAdapter, "listThingPrincipals");
    const device = await testApp.createIotDevice({
      createdBy: userId,
      deviceType: "co2dot",
      thingArn: null,
    });

    const result = await useCase.execute(device.id, userId);

    assertSuccess(result);
    expect(listSpy).not.toHaveBeenCalled();
    expect(deleteThingSpy).not.toHaveBeenCalled();
    const rows = await testApp.database
      .select()
      .from(iotDevices)
      .where(eq(iotDevices.id, device.id));
    expect(rows).toHaveLength(0);
  });

  it("revokes and detaches a live certificate before deleting the Thing", async () => {
    const revokeSpy = vi
      .spyOn(awsAdapter, "setCertificateStatus")
      .mockResolvedValue(success(undefined));
    const detachSpy = vi
      .spyOn(awsAdapter, "detachThingPrincipal")
      .mockResolvedValue(success(undefined));
    vi.spyOn(awsAdapter, "listThingPrincipals").mockResolvedValue(
      success(["arn:aws:iot:eu-central-1:000000000000:cert/cert-live"]),
    );
    const device = await testApp.createIotDevice({
      createdBy: userId,
      status: "active",
      certificateId: "cert-live",
      certificateArn: "arn:aws:iot:eu-central-1:000000000000:cert/cert-live",
    });

    const result = await useCase.execute(device.id, userId);

    assertSuccess(result);
    expect(revokeSpy).toHaveBeenCalledWith("cert-live", "REVOKED");
    expect(detachSpy).toHaveBeenCalledWith(
      device.thingName,
      "arn:aws:iot:eu-central-1:000000000000:cert/cert-live",
    );
    expect(deleteThingSpy).toHaveBeenCalledWith(device.thingName, 1);
  });

  it("returns 404 for a missing device", async () => {
    const result = await useCase.execute(faker.string.uuid(), userId);

    assertFailure(result);
    expect(result.error.statusCode).toBe(404);
  });

  it("propagates a repository lookup failure", async () => {
    vi.spyOn(repo, "findByIdForUpdate").mockRejectedValue(AppError.internal("db unavailable"));

    const result = await useCase.execute(faker.string.uuid(), userId);

    assertFailure(result);
    expect(result.error.message).toBe("db unavailable");
  });

  it("propagates the failure when revoking the certificate fails", async () => {
    vi.spyOn(awsAdapter, "setCertificateStatus").mockResolvedValue(
      failure(AppError.internal("revoke failed")),
    );
    const device = await testApp.createIotDevice({
      createdBy: userId,
      status: "active",
      certificateId: "cert-live",
      certificateArn: "arn:aws:iot:eu-central-1:000000000000:cert/cert-live",
    });

    const result = await useCase.execute(device.id, userId);

    assertFailure(result);
    expect(result.error.message).toBe("revoke failed");
    expect(deleteThingSpy).not.toHaveBeenCalled();
  });

  it("propagates the failure when detaching the principal fails", async () => {
    vi.spyOn(awsAdapter, "setCertificateStatus").mockResolvedValue(success(undefined));
    vi.spyOn(awsAdapter, "listThingPrincipals").mockResolvedValue(
      success(["arn:aws:iot:eu-central-1:000000000000:cert/cert-live"]),
    );
    vi.spyOn(awsAdapter, "detachThingPrincipal").mockResolvedValue(
      failure(AppError.internal("detach failed")),
    );
    const device = await testApp.createIotDevice({
      createdBy: userId,
      status: "active",
      certificateId: "cert-live",
      certificateArn: "arn:aws:iot:eu-central-1:000000000000:cert/cert-live",
    });

    const result = await useCase.execute(device.id, userId);

    assertFailure(result);
    expect(result.error.message).toBe("detach failed");
    expect(deleteThingSpy).not.toHaveBeenCalled();
  });

  it("detaches a Cognito identity principal from a certificate-less mobile device", async () => {
    const detachSpy = vi
      .spyOn(awsAdapter, "detachThingPrincipal")
      .mockResolvedValue(success(undefined));
    vi.spyOn(awsAdapter, "listThingPrincipals").mockResolvedValue(
      success(["eu-central-1:cognito-identity-1"]),
    );
    const device = await testApp.createIotDevice({
      createdBy: userId,
      deviceType: "mobile",
      status: "active",
    });

    const result = await useCase.execute(device.id, userId);

    assertSuccess(result);
    expect(detachSpy).toHaveBeenCalledWith(device.thingName, "eu-central-1:cognito-identity-1");
    expect(deleteThingSpy).toHaveBeenCalledWith(device.thingName, 1);
  });

  it("propagates the failure when listing thing principals fails", async () => {
    vi.spyOn(awsAdapter, "listThingPrincipals").mockResolvedValue(
      failure(AppError.internal("list failed")),
    );
    const device = await testApp.createIotDevice({ createdBy: userId });

    const result = await useCase.execute(device.id, userId);

    assertFailure(result);
    expect(deleteThingSpy).not.toHaveBeenCalled();
  });

  it("propagates the failure when deleting the Thing fails", async () => {
    vi.spyOn(awsAdapter, "deleteThing").mockResolvedValue(
      failure(AppError.internal("delete thing failed")),
    );
    const device = await testApp.createIotDevice({ createdBy: userId });

    const result = await useCase.execute(device.id, userId);

    assertFailure(result);
    expect(result.error.message).toBe("delete thing failed");
  });

  describe("the registry's lakehouse copy", () => {
    const owed = () => testApp.database.select().from(experimentDataOutbox);

    it("is owed the device's removal in the same transaction, and the worker nudged", async () => {
      const nudge = vi.spyOn(testApp.module.get(ExperimentDataOutboxWorker), "nudge");
      const device = await testApp.createIotDevice({ createdBy: userId });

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

    it("keeps the device when the copy its removal owes cannot be written", async () => {
      vi.spyOn(testApp.module.get(ExperimentDataOutboxRepository), "owe").mockRejectedValue(
        new Error("outbox unavailable"),
      );
      const nudge = vi.spyOn(testApp.module.get(ExperimentDataOutboxWorker), "nudge");
      const device = await testApp.createIotDevice({ createdBy: userId });

      assertFailure(await useCase.execute(device.id, userId));

      const stored = await repo.findById(device.id);
      assertSuccess(stored);
      expect(stored.value?.id).toBe(device.id);
      expect(nudge).not.toHaveBeenCalled();
    });
  });

  it("propagates the failure when the repository delete fails", async () => {
    vi.spyOn(repo, "delete").mockRejectedValue(AppError.internal("db delete failed"));
    const device = await testApp.createIotDevice({ createdBy: userId });

    const result = await useCase.execute(device.id, userId);

    assertFailure(result);
    expect(result.error.message).toBe("db delete failed");
  });

  /** One device in an organization, shared with an admin and a viewer. */
  async function sharedDevice() {
    const audience = await seedResourceAudience(testApp);
    const resourceId = (
      await testApp.createIotDevice({
        name: "Greenhouse MultispeQ",
        createdBy: audience.owner,
        organizationId: audience.organizationId,
      })
    ).id;
    await grantResourceAudience(testApp, audience, "device", resourceId);
    return { audience, resourceId };
  }

  it("tells the grantees and the owner, not the deleter, and queues their emails", async () => {
    const { audience, resourceId } = await sharedDevice();

    assertSuccess(await useCase.execute(resourceId, audience.actor));

    expect(await audienceNotifications(testApp, audience)).toEqual(
      heardByAllButTheActor(audience, (recipientId) => ({
        type: "resource_deleted",
        recipientId,
        actorId: audience.actor,
        resourceType: "device",
        resourceId,
        params: { resourceName: "Greenhouse MultispeQ" },
      })),
    );
    expect(await audienceDeliveries(testApp, audience)).toEqual(
      heardByAllButTheActor(audience, () => ({ type: "resource_deleted", status: "pending" })),
    );
  });

  it("still deletes, telling nobody, when the members cannot be read", async () => {
    const { audience, resourceId } = await sharedDevice();
    vi.spyOn(testApp.module.get(SharingRepository), "listMemberIds").mockResolvedValue(
      failure(AppError.internal("members unavailable")),
    );

    assertSuccess(await useCase.execute(resourceId, audience.actor));

    expect(
      await testApp.database.select().from(iotDevices).where(eq(iotDevices.id, resourceId)),
    ).toEqual([]);
    expect(await testApp.database.select().from(notifications)).toEqual([]);
  });

  it("still deletes, telling nobody, when the resource cannot be named", async () => {
    const { audience, resourceId } = await sharedDevice();
    vi.spyOn(testApp.module.get(SharingRepository), "findResourceName").mockResolvedValue(
      failure(AppError.internal("names unavailable")),
    );

    assertSuccess(await useCase.execute(resourceId, audience.actor));

    expect(
      await testApp.database.select().from(iotDevices).where(eq(iotDevices.id, resourceId)),
    ).toEqual([]);
    expect(await testApp.database.select().from(notifications)).toEqual([]);
  });

  it("still deletes when the notification cannot be stored", async () => {
    const { audience, resourceId } = await sharedDevice();
    vi.spyOn(testApp.module.get(NotificationRepository), "insertMany").mockResolvedValue(
      failure(AppError.internal("notifications unavailable")),
    );

    assertSuccess(await useCase.execute(resourceId, audience.actor));

    expect(
      await testApp.database.select().from(iotDevices).where(eq(iotDevices.id, resourceId)),
    ).toEqual([]);
    expect(await testApp.database.select().from(notifications)).toEqual([]);
  });
});
