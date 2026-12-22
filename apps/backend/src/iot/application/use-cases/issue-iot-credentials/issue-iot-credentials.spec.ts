import { experimentDataOutbox } from "@repo/database";

import { AwsAdapter } from "../../../../common/modules/aws/aws.adapter";
import { assertFailure, assertSuccess, failure, success } from "../../../../common/utils/fp-utils";
import { AppError } from "../../../../common/utils/fp-utils";
import { ExperimentDataOutboxWorker } from "../../../../experiments/application/services/experiment-data-outbox.worker";
import { ExperimentDataOutboxRepository } from "../../../../experiments/core/repositories/experiment-data-outbox.repository";
import { TestHarness } from "../../../../test/test-harness";
import { IotDeviceRepository } from "../../../core/repositories/iot-device.repository";
import { IssueIotCredentialsUseCase } from "./issue-iot-credentials";

const CERT = {
  certificateId: "cert-123",
  certificateArn: "arn:aws:iot:eu-central-1:000000000000:cert/cert-123",
  certificatePem: "-----BEGIN CERTIFICATE-----\nMOCK\n-----END CERTIFICATE-----",
  publicKey: "-----BEGIN PUBLIC KEY-----\nMOCK\n-----END PUBLIC KEY-----",
  privateKey: "-----BEGIN RSA PRIVATE KEY-----\nMOCK\n-----END RSA PRIVATE KEY-----",
};

describe("IssueIotCredentialsUseCase", () => {
  const testApp = TestHarness.App;
  let useCase: IssueIotCredentialsUseCase;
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
    useCase = testApp.module.get(IssueIotCredentialsUseCase);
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

  const createDevice = async (status: "registered" | "active" | "revoked" = "registered") => {
    seq++;
    const created = await repo.transaction((tx) =>
      repo.create(
        tx,
        {
          thingName: `ambyte_issue_${seq}`,
          thingArn: `arn:aws:iot:eu-central-1:000000000000:thing/ambyte_issue_${seq}`,
          serialNumber: `SN-ISSUE-${seq}`,
          name: null,
          deviceType: "ambyte",
        },
        userId,
      ),
    );
    assertSuccess(created);
    const device = created.value;
    if (status === "active") {
      await repo.transaction((tx) =>
        repo.update(tx, device.id, {
          status: "active",
          certificateId: "old-cert",
          certificateArn: "arn:old",
        }),
      );
    }
    if (status === "revoked") {
      await repo.transaction((tx) =>
        repo.update(tx, device.id, {
          status: "revoked",
          certificateId: null,
          certificateArn: null,
        }),
      );
    }
    return device;
  };

  const mockHappyPath = () => ({
    createCertificate: vi
      .spyOn(awsAdapter, "createDeviceCertificate")
      .mockResolvedValue(success(CERT)),
    attachPrincipal: vi
      .spyOn(awsAdapter, "attachThingPrincipal")
      .mockResolvedValue(success(undefined)),
    attachPolicies: vi
      .spyOn(awsAdapter, "attachDevicePolicies")
      .mockResolvedValue(success(undefined)),
  });

  it("issues a certificate, activates the device, and returns the show-once bundle", async () => {
    mockHappyPath();
    const device = await createDevice("registered");

    const result = await useCase.execute(device.id, userId);

    assertSuccess(result);
    expect(result.value).toEqual(CERT);

    const stored = await repo.findById(device.id);
    assertSuccess(stored);
    expect(stored.value?.status).toBe("active");
    expect(stored.value?.certificateId).toBe(CERT.certificateId);
    expect(stored.value?.certificateArn).toBe(CERT.certificateArn);
  });

  it("re-issues a certificate for a revoked device", async () => {
    mockHappyPath();
    const device = await createDevice("revoked");

    const result = await useCase.execute(device.id, userId);

    assertSuccess(result);
    expect(result.value).toEqual(CERT);

    const stored = await repo.findById(device.id);
    assertSuccess(stored);
    expect(stored.value?.status).toBe("active");
    expect(stored.value?.certificateId).toBe(CERT.certificateId);
  });

  it("rejects issuing when the device already has a live certificate", async () => {
    const device = await createDevice("active");

    const result = await useCase.execute(device.id, userId);

    assertFailure(result);
    expect(result.error.statusCode).toBe(400);
  });

  it("revokes the new certificate when principal attachment fails", async () => {
    vi.spyOn(awsAdapter, "createDeviceCertificate").mockResolvedValue(success(CERT));
    vi.spyOn(awsAdapter, "attachThingPrincipal").mockResolvedValue(
      failure(AppError.internal("attach failed")),
    );
    const revokeSpy = vi
      .spyOn(awsAdapter, "setCertificateStatus")
      .mockResolvedValue(success(undefined));
    const device = await createDevice("registered");

    const result = await useCase.execute(device.id, userId);

    assertFailure(result);
    expect(revokeSpy).toHaveBeenCalledWith(CERT.certificateId, "REVOKED");

    const stored = await repo.findById(device.id);
    assertSuccess(stored);
    expect(stored.value?.status).toBe("registered");
  });

  it("propagates the failure when the certificate cannot be created", async () => {
    vi.spyOn(awsAdapter, "createDeviceCertificate").mockResolvedValue(
      failure(AppError.internal("cert failed")),
    );
    const device = await createDevice("registered");

    const result = await useCase.execute(device.id, userId);

    assertFailure(result);
    expect(result.error.message).toBe("cert failed");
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

  it("detaches and revokes the certificate when policy attachment fails", async () => {
    vi.spyOn(awsAdapter, "createDeviceCertificate").mockResolvedValue(success(CERT));
    vi.spyOn(awsAdapter, "attachThingPrincipal").mockResolvedValue(success(undefined));
    vi.spyOn(awsAdapter, "attachDevicePolicies").mockResolvedValue(
      failure(AppError.internal("policy failed")),
    );
    const detachSpy = vi
      .spyOn(awsAdapter, "detachThingPrincipal")
      .mockResolvedValue(success(undefined));
    const revokeSpy = vi
      .spyOn(awsAdapter, "setCertificateStatus")
      .mockResolvedValue(success(undefined));
    const device = await createDevice("registered");

    const result = await useCase.execute(device.id, userId);

    assertFailure(result);
    expect(detachSpy).toHaveBeenCalledWith(device.thingName, CERT.certificateArn);
    expect(revokeSpy).toHaveBeenCalledWith(CERT.certificateId, "REVOKED");

    const stored = await repo.findById(device.id);
    assertSuccess(stored);
    expect(stored.value?.status).toBe("registered");
  });

  it("rolls the certificate back when persistence fails", async () => {
    mockHappyPath();
    const revokeSpy = vi
      .spyOn(awsAdapter, "setCertificateStatus")
      .mockResolvedValue(success(undefined));
    vi.spyOn(awsAdapter, "detachThingPrincipal").mockResolvedValue(success(undefined));
    const device = await createDevice("registered");
    vi.spyOn(repo, "update").mockRejectedValue(AppError.internal("write failed"));

    const result = await useCase.execute(device.id, userId);

    assertFailure(result);
    expect(result.error.message).toBe("write failed");
    expect(revokeSpy).toHaveBeenCalledWith(CERT.certificateId, "REVOKED");
  });

  it("fails with an internal error when persistence matches no row", async () => {
    mockHappyPath();
    vi.spyOn(awsAdapter, "setCertificateStatus").mockResolvedValue(success(undefined));
    vi.spyOn(awsAdapter, "detachThingPrincipal").mockResolvedValue(success(undefined));
    const device = await createDevice("registered");
    vi.spyOn(repo, "update").mockResolvedValue(null);

    const result = await useCase.execute(device.id, userId);

    assertFailure(result);
    expect(result.error.statusCode).toBe(500);
  });

  it("returns the original failure even when best-effort cleanup also fails", async () => {
    vi.spyOn(awsAdapter, "createDeviceCertificate").mockResolvedValue(success(CERT));
    vi.spyOn(awsAdapter, "attachThingPrincipal").mockResolvedValue(success(undefined));
    vi.spyOn(awsAdapter, "attachDevicePolicies").mockResolvedValue(
      failure(AppError.internal("policy failed")),
    );
    vi.spyOn(awsAdapter, "detachThingPrincipal").mockResolvedValue(
      failure(AppError.internal("detach failed")),
    );
    vi.spyOn(awsAdapter, "setCertificateStatus").mockResolvedValue(
      failure(AppError.internal("revoke failed")),
    );
    const device = await createDevice("registered");

    const result = await useCase.execute(device.id, userId);

    assertFailure(result);
    expect(result.error.message).toBe("policy failed");
  });

  it("refuses a retired device until it is reinstated", async () => {
    const device = await testApp.createIotDevice({ createdBy: userId, status: "retired" });

    const result = await useCase.execute(device.id, userId);

    assertFailure(result);
    expect(result.error.code).toBe("DEVICE_RETIRED");
  });

  describe("a device registered without a thing", () => {
    const THING_NAME = "ambyte_E8:F6:0A:B1:1D:D4";
    const THING = {
      thingName: THING_NAME,
      thingArn: `arn:aws:iot:eu-central-1:000000000000:thing/${THING_NAME}`,
      created: true,
    };

    const createThinglessDevice = () =>
      testApp.createIotDevice({
        createdBy: userId,
        deviceType: "ambyte",
        serialNumber: "E8:F6:0A:B1:1D:D4",
        thingName: THING_NAME,
        thingArn: null,
      });

    const storedArn = async (deviceId: string) => {
      const stored = await repo.findById(deviceId);
      assertSuccess(stored);
      return stored.value?.thingArn;
    };

    it("creates the thing under the stored name before the certificate, and saves its ARN", async () => {
      const { createCertificate, attachPrincipal } = mockHappyPath();
      const createThing = vi.spyOn(awsAdapter, "createThing").mockResolvedValue(success(THING));
      const device = await createThinglessDevice();

      assertSuccess(await useCase.execute(device.id, userId));

      expect(createThing).toHaveBeenCalledWith({
        thingName: THING_NAME,
        attributes: { deviceType: "ambyte", serialNumber: "E8:F6:0A:B1:1D:D4" },
      });
      expect(createThing.mock.invocationCallOrder[0]).toBeLessThan(
        createCertificate.mock.invocationCallOrder[0],
      );
      expect(attachPrincipal).toHaveBeenCalledWith(THING_NAME, CERT.certificateArn);
      expect(await storedArn(device.id)).toBe(THING.thingArn);
    });

    it("reuses the thing on a retry after its ARN could not be saved", async () => {
      const { createCertificate } = mockHappyPath();
      const createThing = vi.spyOn(awsAdapter, "createThing").mockResolvedValue(success(THING));
      vi.spyOn(repo, "update").mockRejectedValueOnce(new Error("connection reset"));
      const device = await createThinglessDevice();

      assertFailure(await useCase.execute(device.id, userId));
      expect(await storedArn(device.id)).toBeNull();
      expect(createCertificate).not.toHaveBeenCalled();

      const retry = await useCase.execute(device.id, userId);

      assertSuccess(retry);
      expect(createThing).toHaveBeenCalledTimes(2);
      expect(createThing).toHaveBeenLastCalledWith(
        expect.objectContaining({ thingName: THING_NAME }),
      );
      expect(await storedArn(device.id)).toBe(THING.thingArn);
    });

    it("keeps the ARN when the certificate fails, so the retry does not create the thing again", async () => {
      const { createCertificate, attachPrincipal } = mockHappyPath();
      const createThing = vi.spyOn(awsAdapter, "createThing").mockResolvedValue(success(THING));
      createCertificate.mockResolvedValueOnce(failure(AppError.internal("cert quota")));
      const device = await createThinglessDevice();

      assertFailure(await useCase.execute(device.id, userId));
      expect(await storedArn(device.id)).toBe(THING.thingArn);

      assertSuccess(await useCase.execute(device.id, userId));
      expect(createThing).toHaveBeenCalledTimes(1);
      expect(attachPrincipal).toHaveBeenCalledWith(THING_NAME, CERT.certificateArn);
    });

    it("issues nothing when the thing cannot be created", async () => {
      const { createCertificate } = mockHappyPath();
      vi.spyOn(awsAdapter, "createThing").mockResolvedValue(
        failure(AppError.internal("AWS unreachable")),
      );
      const device = await createThinglessDevice();

      assertFailure(await useCase.execute(device.id, userId));

      expect(createCertificate).not.toHaveBeenCalled();
      expect(await storedArn(device.id)).toBeNull();
    });
  });

  describe("a family that never connects to the broker", () => {
    it.each([
      ["minipar", "MiniPAR"],
      ["ambit", "Ambit"],
      ["multispeq", "MultispeQ"],
    ] as const)(
      "refuses a %s with FAMILY_NEVER_CONNECTS and calls no AWS",
      async (deviceType, productName) => {
        const createThing = vi.spyOn(awsAdapter, "createThing");
        const createCertificate = vi.spyOn(awsAdapter, "createDeviceCertificate");
        const device = await testApp.createIotDevice({
          createdBy: userId,
          deviceType,
          thingArn: null,
        });

        const result = await useCase.execute(device.id, userId);

        assertFailure(result);
        expect(result.error.statusCode).toBe(400);
        expect(result.error.code).toBe("FAMILY_NEVER_CONNECTS");
        expect(result.error.details).toEqual({ productName });
        expect(createThing).not.toHaveBeenCalled();
        expect(createCertificate).not.toHaveBeenCalled();
      },
    );

    it("keeps a phone's existing refusal", async () => {
      const phone = await testApp.createIotDevice({
        createdBy: userId,
        deviceType: "mobile",
        status: "active",
      });

      const result = await useCase.execute(phone.id, userId);

      assertFailure(result);
      expect(result.error.code).toBe("IOT_CREDENTIALS_INVALID_STATE");
      expect(result.error.message).toContain("already has a certificate");
    });
  });

  describe("the registry's lakehouse copy", () => {
    const owed = () => testApp.database.select().from(experimentDataOutbox);

    it("is owed the device's activation in the same transaction, and the worker nudged", async () => {
      mockHappyPath();
      const nudge = vi.spyOn(testApp.module.get(ExperimentDataOutboxWorker), "nudge");
      const device = await createDevice("registered");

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

    it("keeps the device without credentials, and revokes the new ones, when the copy it owes cannot be written", async () => {
      mockHappyPath();
      const revoke = vi
        .spyOn(awsAdapter, "setCertificateStatus")
        .mockResolvedValue(success(undefined));
      vi.spyOn(awsAdapter, "detachThingPrincipal").mockResolvedValue(success(undefined));
      vi.spyOn(testApp.module.get(ExperimentDataOutboxRepository), "owe").mockRejectedValue(
        new Error("outbox unavailable"),
      );
      const nudge = vi.spyOn(testApp.module.get(ExperimentDataOutboxWorker), "nudge");
      const device = await createDevice("registered");

      assertFailure(await useCase.execute(device.id, userId));

      const stored = await repo.findById(device.id);
      assertSuccess(stored);
      expect(stored.value?.status).toBe("registered");
      expect(stored.value?.certificateId).toBeNull();
      expect(revoke).toHaveBeenCalledWith(CERT.certificateId, "REVOKED");
      expect(nudge).not.toHaveBeenCalled();
    });
  });
});
