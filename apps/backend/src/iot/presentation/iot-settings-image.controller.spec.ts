import {
  AttachPolicyCommand,
  AttachThingPrincipalCommand,
  CreateKeysAndCertificateCommand,
  CreateThingCommand,
  DescribeEndpointCommand,
  DetachThingPrincipalCommand,
  IoTClient,
  UpdateCertificateCommand,
} from "@aws-sdk/client-iot";
import { ORPCError } from "@orpc/server";
import { mockClient } from "aws-sdk-client-mock";
import { StatusCodes } from "http-status-codes";
import type { MockInstance } from "vitest";
import { z } from "zod";

import { contract } from "@repo/api/contract";
import type { IotSettingsImage } from "@repo/api/domains/iot/iot.schema";

import { ErrorReporterService } from "../../common/modules/analytics/services/errors/error-reporter.service";
import { assertSuccess } from "../../common/utils/fp-utils";
import { TestHarness } from "../../test/test-harness";
import type { SuperTestResponse } from "../../test/test-harness";
import { IssueIotSettingsImageUseCase } from "../application/use-cases/issue-iot-settings-image/issue-iot-settings-image";
import { IotDeviceRepository } from "../core/repositories/iot-device.repository";

const iotMock = mockClient(IoTClient);

const ENDPOINT = "a1b2c3d4e5f6g7-ats.iot.eu-central-1.amazonaws.com";
const KEY_LINES = [
  "S0VZLUxJTkUtT05FLW9mLWEtZml4dHVyZS1rZXktdGhhdC1tdXN0LW5ldmVyLWxl",
  "S0VZLUxJTkUtVFdPLW9mLWEtZml4dHVyZS1rZXktdGhhdC1tdXN0LW5ldmVyLWxv",
  "S0VZLUxJTkUtVEhSRUUtb2YtYS1maXh0dXJlLWtleS10aGF0LW11c3QtbmV2ZXIt",
];
const PRIVATE_KEY = [
  "-----BEGIN RSA PRIVATE KEY-----",
  ...KEY_LINES,
  "-----END RSA PRIVATE KEY-----",
  "",
].join("\n");
const NETWORKS = [
  { ssid: "JII-Bench", password: "first-network-secret" },
  { ssid: "Greenhouse", password: "second-network-secret" },
  { ssid: "Field-Station", password: "third-network-secret" },
];
const SECRETS = [PRIVATE_KEY, ...KEY_LINES, ...NETWORKS.map((network) => network.password)];

/** Every line the backend's pino wrote, as the deployed service writes it. */
const written: string[] = [];
const zLogLine = z.record(z.string(), z.unknown());
const lines = () => written.map((line) => zLogLine.parse(JSON.parse(line)));

function stubIot(failing?: "attach-principal" | "attach-policy" | "endpoint") {
  const awsRefusal = new Error("AWS IoT refused the call");

  iotMock.on(CreateThingCommand).callsFake((input: { thingName: string }) => ({
    thingName: input.thingName,
    thingArn: `arn:aws:iot:eu-central-1:000000000000:thing/${input.thingName}`,
  }));
  iotMock.on(CreateKeysAndCertificateCommand).resolves({
    certificateId: "cert-new",
    certificateArn: "arn:aws:iot:eu-central-1:000000000000:cert/cert-new",
    certificatePem: "-----BEGIN CERTIFICATE-----\nQ0VSVA==\n-----END CERTIFICATE-----\n",
    keyPair: {
      PublicKey: "-----BEGIN PUBLIC KEY-----\nUFVC\n-----END PUBLIC KEY-----\n",
      PrivateKey: PRIVATE_KEY,
    },
  });
  iotMock.on(DetachThingPrincipalCommand).resolves({});
  iotMock.on(UpdateCertificateCommand).resolves({});

  if (failing === "attach-principal") {
    iotMock.on(AttachThingPrincipalCommand).rejects(awsRefusal);
  } else {
    iotMock.on(AttachThingPrincipalCommand).resolves({});
  }

  if (failing === "attach-policy") {
    iotMock.on(AttachPolicyCommand).rejects(awsRefusal);
  } else {
    iotMock.on(AttachPolicyCommand).resolves({});
  }

  if (failing === "endpoint") {
    iotMock.on(DescribeEndpointCommand).rejects(awsRefusal);
  } else {
    iotMock.on(DescribeEndpointCommand).resolves({ endpointAddress: ENDPOINT });
  }
}

// What an error report carries: the error as PostHog serializes it, and its properties.
function reportedText(reports: MockInstance<ErrorReporterService["report"]>) {
  return reports.mock.calls.map(([error, properties]) =>
    JSON.stringify({
      ...(error instanceof ORPCError
        ? { error: JSON.stringify(error), stack: error.stack, cause: error.cause }
        : { error: String(error) }),
      properties,
    }),
  );
}

describe("IotSettingsImageController", () => {
  const testApp = TestHarness.App;
  let userId: string;
  let reports: MockInstance<ErrorReporterService["report"]>;

  beforeAll(async () => {
    await testApp.setup({
      mock: { AnalyticsAdapter: true },
      logTo: { write: (line: string) => void written.push(line) },
    });
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    iotMock.reset();
    written.length = 0;
    userId = await testApp.createTestUser({ name: "Bench operator" });
    reports = vi.spyOn(testApp.module.get(ErrorReporterService), "report");
  });

  afterEach(() => {
    vi.restoreAllMocks();
    testApp.afterEach();
  });

  afterAll(async () => {
    iotMock.restore();
    await testApp.teardown();
  });

  const createAmbyte = (status: "registered" | "active" = "registered") =>
    testApp.createIotDevice({
      createdBy: userId,
      deviceType: "ambyte",
      name: "Ambyte gateway 01",
      status,
      ...(status === "active"
        ? {
            certificateId: "cert-old",
            certificateArn: "arn:aws:iot:eu-central-1:000000000000:cert/cert-old",
          }
        : { thingArn: null }),
    });

  const requestImage = async (
    deviceId: string,
    { timezone = "Europe/Amsterdam", caller = userId }: { timezone?: string; caller?: string } = {},
  ) => {
    const { experiment } = await testApp.createExperiment({ name: "Canopy", userId: caller });

    return testApp
      .post(testApp.resolveOrpcPath(contract.iot.issueIotSettingsImage, { deviceId }))
      .withAuth(caller)
      .send({
        experimentId: experiment.id,
        networks: NETWORKS,
        timezone,
        firmwareVersion: "1.10.1",
      });
  };

  const certificateOf = async (deviceId: string) => {
    const found = await testApp.module.get(IotDeviceRepository).findById(deviceId);
    assertSuccess(found);
    return found.value?.certificateId;
  };

  // Runs first: the IoT service keeps a resolved broker endpoint for the process.
  describe("keeps every secret out of the logs and error reports", () => {
    const expectNoSecrets = (response: SuperTestResponse<unknown>, secrets = SECRETS) => {
      const surfaces = [...written, ...reportedText(reports), JSON.stringify(response.body)];
      for (const secret of secrets) {
        for (const surface of surfaces) {
          expect(surface).not.toContain(secret);
        }
      }
    };

    it("when AWS fails the broker endpoint, before anything is issued or revoked", async () => {
      stubIot("endpoint");
      const device = await createAmbyte("active");

      const response = await requestImage(device.id);

      expect(response.status).toBe(StatusCodes.INTERNAL_SERVER_ERROR);
      expect(reports).toHaveBeenCalled();
      expect(iotMock.commandCalls(CreateKeysAndCertificateCommand)).toHaveLength(0);
      expect(iotMock.commandCalls(UpdateCertificateCommand)).toHaveLength(0);
      expect(await certificateOf(device.id)).toBe("cert-old");
      expectNoSecrets(response);
    });

    it.each([
      ["attaching the new certificate", "attach-principal", "registered"],
      ["attaching policies while rotating", "attach-policy", "active"],
    ] as const)("when AWS fails %s", async (_, failing, status) => {
      stubIot(failing);
      const device = await createAmbyte(status);

      const response = await requestImage(device.id);

      expect(response.status).toBe(StatusCodes.INTERNAL_SERVER_ERROR);
      expect(reports).toHaveBeenCalled();
      expect(iotMock.commandCalls(CreateKeysAndCertificateCommand)).toHaveLength(1);
      expectNoSecrets(response);
    });

    it("when the image is built", async () => {
      stubIot();
      const device = await createAmbyte();

      const response: SuperTestResponse<IotSettingsImage> = await requestImage(device.id);

      expect(response.status).toBe(StatusCodes.CREATED);
      for (const surface of [...written, ...reportedText(reports)]) {
        expect(surface).not.toContain(response.body.image);
        for (const secret of SECRETS) {
          expect(surface).not.toContain(secret);
        }
      }
    });

    it("when the contract refuses the body", async () => {
      const device = await createAmbyte();
      const { experiment } = await testApp.createExperiment({ name: "Canopy", userId });
      const fourth = { ssid: "Fourth", password: "fourth-network-secret" };

      const response = await testApp
        .post(testApp.resolveOrpcPath(contract.iot.issueIotSettingsImage, { deviceId: device.id }))
        .withAuth(userId)
        .send({
          experimentId: experiment.id,
          networks: [...NETWORKS, fourth],
          timezone: "Europe/Amsterdam",
          firmwareVersion: "1.10.1",
        });

      expect(response.status).toBe(StatusCodes.BAD_REQUEST);
      expectNoSecrets(response, [...SECRETS, fourth.password]);
    });

    it("logs each request line with only its id, method and URL", async () => {
      stubIot("endpoint");
      const device = await createAmbyte();
      const path = testApp.resolveOrpcPath(contract.iot.issueIotSettingsImage, {
        deviceId: device.id,
      });

      await requestImage(device.id);

      const requestLines = lines().filter((line) => line.req !== undefined);
      expect(requestLines.map((line) => line.msg)).toContain("Issuing an Ambyte settings image");
      for (const line of requestLines) {
        const { id } = z.object({ id: z.string() }).parse(line.req);
        expect(line.req).toEqual({ id, method: "POST", url: path });
      }
    });
  });

  it("answers an Ambyte's settings image once (201)", async () => {
    stubIot();
    const device = await createAmbyte();

    const response: SuperTestResponse<IotSettingsImage> = await requestImage(device.id);

    expect(response.status).toBe(StatusCodes.CREATED);
    expect(response.body).toMatchObject({
      thingName: device.thingName,
      endpoint: ENDPOINT,
      networkCount: 1,
      offset: 0x9000,
    });
    expect(Buffer.from(response.body.image, "base64")).toHaveLength(0x6000);
  });

  describe("reason codes in production", () => {
    beforeEach(() => {
      vi.stubEnv("NODE_ENV", "production");
    });

    afterEach(() => {
      vi.unstubAllEnvs();
    });

    it("refuses a zone the firmware lacks with TIMEZONE_NOT_IN_FIRMWARE (400)", async () => {
      stubIot();
      const device = await createAmbyte();

      const response = await requestImage(device.id, { timezone: "Mars/Olympus_Mons" });

      expect(response.status).toBe(StatusCodes.BAD_REQUEST);
      expect(response.body).toMatchObject({
        data: { code: "TIMEZONE_NOT_IN_FIRMWARE", details: { timezone: "Mars/Olympus_Mons" } },
      });
      expect(iotMock.commandCalls(CreateKeysAndCertificateCommand)).toHaveLength(0);
    });

    it("refuses a MiniPAR with FAMILY_TAKES_NO_SETTINGS_IMAGE (400)", async () => {
      const device = await testApp.createIotDevice({ createdBy: userId, deviceType: "minipar" });

      const response = await requestImage(device.id);

      expect(response.status).toBe(StatusCodes.BAD_REQUEST);
      expect(response.body).toMatchObject({
        data: { code: "FAMILY_TAKES_NO_SETTINGS_IMAGE", details: { productName: "MiniPAR" } },
      });
    });
  });

  describe("device action access", () => {
    async function grantedTo(role: "viewer" | "admin" | null) {
      const device = await createAmbyte();
      const caller = await testApp.createTestUser({});
      if (role) {
        await testApp.addResourceGrant({
          resourceType: "device",
          resourceId: device.id,
          granteeType: "user",
          granteeId: caller,
          role,
        });
      }

      return { deviceId: device.id, caller };
    }

    it.each([
      { name: "a Can view grantee", role: "viewer" },
      { name: "a stranger", role: null },
    ] as const)("refuses $name (403) and issues nothing", async ({ role }) => {
      stubIot();
      const execute = vi.spyOn(testApp.module.get(IssueIotSettingsImageUseCase), "execute");
      const { deviceId, caller } = await grantedTo(role);

      const response = await requestImage(deviceId, { caller });

      expect(response.status).toBe(StatusCodes.FORBIDDEN);
      expect(execute).not.toHaveBeenCalled();
      expect(iotMock.commandCalls(CreateKeysAndCertificateCommand)).toHaveLength(0);
    });

    it("answers a Can edit grantee (201)", async () => {
      stubIot();
      const { deviceId, caller } = await grantedTo("admin");

      const response = await requestImage(deviceId, { caller });

      expect(response.status).toBe(StatusCodes.CREATED);
    });
  });

  it("allows ten requests a minute per person, then returns 429", async () => {
    const device = await testApp.createIotDevice({ createdBy: userId, deviceType: "minipar" });
    const otherId = await testApp.createTestUser({ name: "Second operator" });
    const otherDevice = await testApp.createIotDevice({
      createdBy: otherId,
      deviceType: "minipar",
    });
    const { experiment } = await testApp.createExperiment({ name: "Canopy", userId });
    const send = (caller: string, deviceId: string) =>
      testApp
        .post(testApp.resolveOrpcPath(contract.iot.issueIotSettingsImage, { deviceId }))
        .withAuth(caller)
        .send({
          experimentId: experiment.id,
          networks: NETWORKS,
          timezone: "Europe/Amsterdam",
          firmwareVersion: "1.10.1",
        });

    const statuses: number[] = [];
    for (let i = 0; i < 11; i++) {
      statuses.push((await send(userId, device.id)).status);
    }

    expect(statuses.slice(0, 10)).toEqual(Array<number>(10).fill(StatusCodes.BAD_REQUEST));
    expect(statuses[10]).toBe(StatusCodes.TOO_MANY_REQUESTS);
    expect((await send(otherId, otherDevice.id)).status).toBe(StatusCodes.BAD_REQUEST);
  });
});
