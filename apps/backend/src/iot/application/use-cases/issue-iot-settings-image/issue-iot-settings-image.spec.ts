import type { MockInstance } from "vitest";

import { AwsAdapter } from "../../../../common/modules/aws/aws.adapter";
import { ErrorCodes } from "../../../../common/utils/error-codes";
import {
  AppError,
  assertFailure,
  assertSuccess,
  failure,
  success,
} from "../../../../common/utils/fp-utils";
import { TestHarness } from "../../../../test/test-harness";
import { ExperimentDeviceRepository } from "../../../core/repositories/experiment-device.repository";
import { IotDeviceActionRepository } from "../../../core/repositories/iot-device-action.repository";
import { IotDeviceRepository } from "../../../core/repositories/iot-device.repository";
import { AmbyteSettingsImage } from "../../services/ambyte-settings-image";
import { OnboardDeviceUseCase } from "../onboard-device/onboard-device";
import { IssueIotSettingsImageUseCase } from "./issue-iot-settings-image";

const ENDPOINT = "a1b2c3d4e5f6g7-ats.iot.eu-central-1.amazonaws.com";
const OLD_CERTIFICATE_ID = "cert-old";
const CERT = {
  certificateId: "cert-new",
  certificateArn: "arn:aws:iot:eu-central-1:000000000000:cert/cert-new",
  certificatePem: "-----BEGIN CERTIFICATE-----\nTkVX\n-----END CERTIFICATE-----\n",
  publicKey: "-----BEGIN PUBLIC KEY-----\nUFVC\n-----END PUBLIC KEY-----\n",
  privateKey: "-----BEGIN RSA PRIVATE KEY-----\nS0VZ\n-----END RSA PRIVATE KEY-----\n",
};
const BENCH = { ssid: "JII-Bench", password: "bench-passphrase" };
const FLASH_TIME = 1766400000;

describe("IssueIotSettingsImageUseCase", () => {
  const testApp = TestHarness.App;
  let useCase: IssueIotSettingsImageUseCase;
  let devices: IotDeviceRepository;
  let bindings: ExperimentDeviceRepository;
  let actions: IotDeviceActionRepository;
  let awsAdapter: AwsAdapter;
  let createCertificate: MockInstance<AwsAdapter["createDeviceCertificate"]>;
  let setCertificateStatus: MockInstance<AwsAdapter["setCertificateStatus"]>;
  let userId: string;

  beforeAll(async () => {
    await testApp.setup();
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    userId = await testApp.createTestUser({ name: "Bench operator" });
    useCase = testApp.module.get(IssueIotSettingsImageUseCase);
    devices = testApp.module.get(IotDeviceRepository);
    bindings = testApp.module.get(ExperimentDeviceRepository);
    actions = testApp.module.get(IotDeviceActionRepository);
    awsAdapter = testApp.module.get(AwsAdapter);

    vi.spyOn(awsAdapter, "createThing").mockImplementation((input) =>
      Promise.resolve(
        success({
          thingName: input.thingName,
          thingArn: `arn:aws:iot:eu-central-1:000000000000:thing/${input.thingName}`,
          created: true,
        }),
      ),
    );
    createCertificate = vi
      .spyOn(awsAdapter, "createDeviceCertificate")
      .mockResolvedValue(success(CERT));
    vi.spyOn(awsAdapter, "attachThingPrincipal").mockResolvedValue(success(undefined));
    vi.spyOn(awsAdapter, "attachDevicePolicies").mockResolvedValue(success(undefined));
    vi.spyOn(awsAdapter, "detachThingPrincipal").mockResolvedValue(success(undefined));
    setCertificateStatus = vi
      .spyOn(awsAdapter, "setCertificateStatus")
      .mockResolvedValue(success(undefined));
    vi.spyOn(awsAdapter, "getIotDataEndpoint").mockResolvedValue(success(ENDPOINT));
  });

  afterEach(() => {
    vi.restoreAllMocks();
    testApp.afterEach();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  const createAmbyte = (overrides: Parameters<typeof testApp.createIotDevice>[0]) =>
    testApp.createIotDevice({
      deviceType: "ambyte",
      name: "Ambyte gateway 01",
      serialNumber: "E8:F6:0A:B1:1D:D4",
      thingName: "ambyte_E8:F6:0A:B1:1D:D4",
      ...overrides,
    });

  const createCertifiedAmbyte = (serialNumber?: string) =>
    createAmbyte({
      createdBy: userId,
      ...(serialNumber === undefined ? {} : { serialNumber }),
      status: "active",
      certificateId: OLD_CERTIFICATE_ID,
      certificateArn: `arn:aws:iot:eu-central-1:000000000000:cert/${OLD_CERTIFICATE_ID}`,
    });

  const body = (experimentId: string, timezone = "Europe/Amsterdam") => ({
    experimentId,
    network: BENCH,
    timezone,
    firmwareVersion: "1.10.1",
  });

  const certificateOf = async (deviceId: string) => {
    const found = await devices.findById(deviceId);
    assertSuccess(found);
    return found.value?.certificateId;
  };

  const credentialsWritesOf = async (deviceId: string) => {
    const page = await actions.findPage(deviceId, { kind: "credentials", page: 1, pageSize: 10 });
    assertSuccess(page);
    return page.value.items;
  };

  const expectNothingIssued = () => {
    expect(createCertificate).not.toHaveBeenCalled();
    expect(setCertificateStatus).not.toHaveBeenCalled();
  };

  it("issues a registered Ambyte's credentials, onboards it and builds its image", async () => {
    vi.spyOn(Date, "now").mockReturnValue(FLASH_TIME * 1000);
    const { experiment } = await testApp.createExperiment({ name: "Canopy", userId });
    const device = await createAmbyte({ createdBy: userId, thingArn: null });

    const result = await useCase.execute(device.id, body(experiment.id), userId);

    assertSuccess(result);
    expect(result.value).toMatchObject({
      thingName: device.thingName,
      endpoint: ENDPOINT,
      offset: 0x9000,
    });
    const expected = new AmbyteSettingsImage().build({
      deviceName: "Ambyte gateway 01",
      timezone: "Europe/Amsterdam",
      endpoint: ENDPOINT,
      thingName: device.thingName,
      topicPrefix: `experiment/data_ingest/v1/${experiment.id}/ambyte`,
      certificatePem: CERT.certificatePem,
      privateKeyPem: CERT.privateKey,
      network: BENCH,
      firmwareVersion: "1.10.1",
      flashTime: FLASH_TIME,
    });
    const image = Buffer.from(result.value.image, "base64");
    expect(Buffer.compare(image, expected)).toBe(0);

    expect(await certificateOf(device.id)).toBe(CERT.certificateId);
    const bound = await bindings.listExperimentsByDevice(device.id);
    assertSuccess(bound);
    expect(bound.value?.map((binding) => binding.id)).toEqual([experiment.id]);
  });

  it("starts a pending credentials write that keeps neither the key nor the network", async () => {
    const { experiment } = await testApp.createExperiment({ name: "Canopy", userId });
    const device = await createCertifiedAmbyte();

    const result = await useCase.execute(device.id, body(experiment.id), userId);

    assertSuccess(result);
    const writes = await credentialsWritesOf(device.id);
    expect(writes).toHaveLength(1);
    expect(writes[0]).toMatchObject({
      id: result.value.credentialsWriteId,
      kind: "credentials",
      channel: "bench",
      outcome: "started",
      failure: null,
      finishedAt: null,
      performedBy: { id: userId },
      written: {
        thingName: device.thingName,
        experimentId: experiment.id,
        certificateId: CERT.certificateId,
      },
    });
    const stored = JSON.stringify(writes);
    expect(stored).not.toContain(BENCH.password);
    expect(stored).not.toContain(BENCH.ssid);
    expect(stored).not.toContain("S0VZ");
  });

  it("starts no credentials write when it refuses", async () => {
    const { experiment } = await testApp.createExperiment({ name: "Canopy", userId });
    const device = await createCertifiedAmbyte();

    const result = await useCase.execute(
      device.id,
      body(experiment.id, "Mars/Olympus_Mons"),
      userId,
    );

    assertFailure(result);
    expect(await credentialsWritesOf(device.id)).toEqual([]);
  });

  it("marks the device when onboarding fails after its certificate was rotated", async () => {
    const { experiment } = await testApp.createExperiment({ name: "Canopy", userId });
    const device = await createCertifiedAmbyte();
    vi.spyOn(bindings, "addExperiments").mockResolvedValue(
      failure(AppError.internal("The bindings could not be written")),
    );

    const result = await useCase.execute(device.id, body(experiment.id), userId);

    assertFailure(result);
    expect(setCertificateStatus).toHaveBeenCalledWith(OLD_CERTIFICATE_ID, "REVOKED");
    const writes = await credentialsWritesOf(device.id);
    expect(writes).toHaveLength(1);
    expect(writes[0]).toMatchObject({
      outcome: "failed",
      failure: { step: "issue", code: "SETTINGS_IMAGE_NOT_BUILT", values: {} },
      written: { experimentId: experiment.id, certificateId: CERT.certificateId },
    });
    const marked = await actions.findCredentialsNotOnUnit([device.id]);
    assertSuccess(marked);
    expect(marked.value.has(device.id)).toBe(true);
  });

  it("keeps the reason code of an onboarding refusal that follows the rotation", async () => {
    const { experiment } = await testApp.createExperiment({ name: "Canopy", userId });
    const device = await createCertifiedAmbyte();
    vi.spyOn(testApp.module.get(OnboardDeviceUseCase), "execute").mockResolvedValue(
      failure(
        AppError.reason("Archived meanwhile", "EXPERIMENT_ARCHIVED", { experimentName: "Canopy" }),
      ),
    );

    const result = await useCase.execute(device.id, body(experiment.id), userId);

    assertFailure(result);
    expect(result.error.code).toBe("EXPERIMENT_ARCHIVED");
    const [write] = await credentialsWritesOf(device.id);
    expect(write.failure).toEqual({
      step: "issue",
      code: "EXPERIMENT_ARCHIVED",
      values: { experimentName: "Canopy" },
    });
  });

  it("rotates an Ambyte's certificate, revoking the old one at once", async () => {
    const { experiment } = await testApp.createExperiment({ name: "Canopy", userId });
    const device = await createCertifiedAmbyte();

    const result = await useCase.execute(device.id, body(experiment.id), userId);

    assertSuccess(result);
    expect(setCertificateStatus).toHaveBeenCalledWith(OLD_CERTIFICATE_ID, "REVOKED");
    expect(await certificateOf(device.id)).toBe(CERT.certificateId);
    expect(Buffer.from(result.value.image, "base64").includes(CERT.privateKey)).toBe(true);
  });

  it("writes the device record's name without the spaces around it", async () => {
    const { experiment } = await testApp.createExperiment({ name: "Canopy", userId });
    const device = await createAmbyte({ createdBy: userId, name: "  Gateway 7  " });

    const result = await useCase.execute(device.id, body(experiment.id), userId);

    assertSuccess(result);
    const image = Buffer.from(result.value.image, "base64");
    expect(image.includes("Gateway 7\0")).toBe(true);
    expect(image.includes("  Gateway 7")).toBe(false);
  });

  describe("an experiment refusal leaves the old certificate working", () => {
    it("refuses an experiment the caller cannot contribute to", async () => {
      const stranger = await testApp.createTestUser({});
      const { experiment } = await testApp.createExperiment({ name: "Theirs", userId: stranger });
      const device = await createCertifiedAmbyte();

      const result = await useCase.execute(device.id, body(experiment.id), userId);

      assertFailure(result);
      expect(result.error.code).toBe("CANNOT_CONTRIBUTE_TO_EXPERIMENT");
      expect(result.error.details).toEqual({});
      expectNothingIssued();
      expect(await certificateOf(device.id)).toBe(OLD_CERTIFICATE_ID);
    });

    it("refuses an archived experiment", async () => {
      const { experiment } = await testApp.createExperiment({
        name: "Last season",
        userId,
        status: "archived",
      });
      const device = await createCertifiedAmbyte();

      const result = await useCase.execute(device.id, body(experiment.id), userId);

      assertFailure(result);
      expect(result.error.code).toBe("EXPERIMENT_ARCHIVED");
      expect(result.error.details).toEqual({ experimentName: "Last season" });
      expectNothingIssued();
      expect(await certificateOf(device.id)).toBe(OLD_CERTIFICATE_ID);
    });

    it("refuses a device bound to an experiment the caller cannot see", async () => {
      const stranger = await testApp.createTestUser({});
      const { experiment: hidden } = await testApp.createExperiment({
        name: "Hidden",
        userId: stranger,
      });
      const { experiment } = await testApp.createExperiment({ name: "Canopy", userId });
      const device = await createCertifiedAmbyte();
      assertSuccess(await bindings.addExperiments(device.id, [hidden.id], stranger));

      const result = await useCase.execute(device.id, body(experiment.id), userId);

      assertFailure(result);
      expect(result.error.code).toBe("DEVICE_SERVES_HIDDEN_EXPERIMENTS");
      expectNothingIssued();
      expect(await certificateOf(device.id)).toBe(OLD_CERTIFICATE_ID);
    });
  });

  it("refuses before rotating when the broker endpoint cannot be looked up", async () => {
    vi.spyOn(awsAdapter, "getIotDataEndpoint").mockResolvedValue(
      failure(
        AppError.internal("AWS IoT refused the call", ErrorCodes.AWS_IOT_DESCRIBE_ENDPOINT_FAILED),
      ),
    );
    const { experiment } = await testApp.createExperiment({ name: "Canopy", userId });
    const device = await createCertifiedAmbyte();

    const result = await useCase.execute(device.id, body(experiment.id), userId);

    assertFailure(result);
    expect(result.error.code).toBe(ErrorCodes.AWS_IOT_DESCRIBE_ENDPOINT_FAILED);
    expectNothingIssued();
    expect(await certificateOf(device.id)).toBe(OLD_CERTIFICATE_ID);
  });

  it("refuses a zone the firmware's table lacks before anything is issued", async () => {
    const { experiment } = await testApp.createExperiment({ name: "Canopy", userId });
    const device = await createCertifiedAmbyte();

    const result = await useCase.execute(
      device.id,
      body(experiment.id, "Mars/Olympus_Mons"),
      userId,
    );

    assertFailure(result);
    expect(result.error.code).toBe("TIMEZONE_NOT_IN_FIRMWARE");
    expect(result.error.details).toEqual({ timezone: "Mars/Olympus_Mons" });
    expectNothingIssued();
  });

  it.each([
    ["no name", null],
    ["an empty name", ""],
    ["a name of only spaces", "   "],
  ])("refuses a device with %s with DEVICE_NAME_MISSING", async (_, name) => {
    const { experiment } = await testApp.createExperiment({ name: "Canopy", userId });
    const device = await createAmbyte({ createdBy: userId, name });

    const result = await useCase.execute(device.id, body(experiment.id), userId);

    assertFailure(result);
    expect(result.error.code).toBe("DEVICE_NAME_MISSING");
    expect(result.error.details).toEqual({});
    expectNothingIssued();
  });

  it.each([
    ["a quote in its name", 'Gateway "north"'],
    ["a name longer than the unit keeps", "G".repeat(64)],
    ["a letter outside plain ASCII", "Gewächshaus"],
  ])("refuses a device with %s before anything is issued", async (_, name) => {
    const { experiment } = await testApp.createExperiment({ name: "Canopy", userId });
    const device = await createAmbyte({ createdBy: userId, name });

    const result = await useCase.execute(device.id, body(experiment.id), userId);

    assertFailure(result);
    expect(result.error.code).toBe("DEVICE_NAME_UNFIT_FOR_UNIT");
    expect(result.error.details).toEqual({ maxLength: 63 });
    expectNothingIssued();
  });

  it.each([
    ["minipar", "MiniPAR"],
    ["ambit", "Ambit"],
    ["multispeq", "MultispeQ"],
    ["generic", "generic"],
  ] as const)("refuses a %s with its product name", async (deviceType, productName) => {
    const { experiment } = await testApp.createExperiment({ name: "Canopy", userId });
    const device = await testApp.createIotDevice({ createdBy: userId, deviceType });

    const result = await useCase.execute(device.id, body(experiment.id), userId);

    assertFailure(result);
    expect(result.error.code).toBe("FAMILY_TAKES_NO_SETTINGS_IMAGE");
    expect(result.error.details).toEqual({ productName });
    expectNothingIssued();
  });

  it("refuses an Ambyte under a typed serial before anything is issued, whose unit no bench can check", async () => {
    const { experiment } = await testApp.createExperiment({ name: "Canopy", userId });
    const device = await createCertifiedAmbyte("AMB-07");

    const result = await useCase.execute(device.id, body(experiment.id), userId);

    assertFailure(result);
    expect(result.error).toMatchObject({
      code: "UNIT_NOT_COMPARABLE",
      details: { deviceSerial: "AMB-07" },
    });
    expectNothingIssued();
    expect(await certificateOf(device.id)).toBe(OLD_CERTIFICATE_ID);
    expect(await credentialsWritesOf(device.id)).toEqual([]);
  });

  it("keeps a phone's own refusal and leaves its certificate alone", async () => {
    const { experiment } = await testApp.createExperiment({ name: "Canopy", userId });
    const phone = await testApp.createIotDevice({
      createdBy: userId,
      deviceType: "mobile",
      status: "active",
      certificateId: OLD_CERTIFICATE_ID,
    });

    const result = await useCase.execute(phone.id, body(experiment.id), userId);

    assertFailure(result);
    expect(result.error.code).toBe("IOT_CREDENTIALS_INVALID_STATE");
    expect(result.error.message).toContain("Mobile devices choose their experiments");
    expectNothingIssued();
  });

  it("refuses a retired Ambyte with DEVICE_RETIRED before the endpoint is looked up", async () => {
    const lookup = vi
      .spyOn(awsAdapter, "getIotDataEndpoint")
      .mockResolvedValue(
        failure(
          AppError.internal(
            "AWS IoT refused the call",
            ErrorCodes.AWS_IOT_DESCRIBE_ENDPOINT_FAILED,
          ),
        ),
      );
    const { experiment } = await testApp.createExperiment({ name: "Canopy", userId });
    const device = await createAmbyte({ createdBy: userId, status: "retired" });

    const result = await useCase.execute(device.id, body(experiment.id), userId);

    assertFailure(result);
    expect(result.error.code).toBe("DEVICE_RETIRED");
    expect(lookup).not.toHaveBeenCalled();
    expectNothingIssued();
  });
});
