import { faker } from "@faker-js/faker";
import { Logger } from "@nestjs/common";
import type { AnyProcedureContract } from "@orpc/contract";
import { StatusCodes } from "http-status-codes";
import type { MockInstance } from "vitest";

import { FEATURE_FLAGS } from "@repo/analytics";
import { contract } from "@repo/api/contract";
import { DEVICE_ACTION_ACCESS } from "@repo/api/domains/iot/device-actions";
import type { DeviceAction } from "@repo/api/domains/iot/device-actions";
import type {
  BulkRegisterIotDevicesResult,
  DeviceOnboardingConfig,
  IotDevice,
  IotDeviceDetail,
  IotDeviceList,
  IotDevicePaginatedList,
} from "@repo/api/domains/iot/iot.schema";
import { experimentDevices, sql } from "@repo/database";

import { AuthorizationService } from "../../authorization/authorization.service";
import { AnalyticsAdapter } from "../../common/modules/analytics/analytics.adapter";
import { AwsAdapter } from "../../common/modules/aws/aws.adapter";
import { DatabricksAdapter } from "../../common/modules/databricks/databricks.adapter";
import { DatabricksSqlService } from "../../common/modules/databricks/services/sql/sql.service";
import { ServingStoreClientService } from "../../common/modules/serving-store/services/client/client.service";
import { AppError, failure, success } from "../../common/utils/fp-utils";
import type { MockAnalyticsAdapter } from "../../test/mocks/adapters/analytics.adapter.mock";
import { TestHarness } from "../../test/test-harness";
import type { SuperTestResponse } from "../../test/test-harness";
import { DeviceDataSourceService } from "../application/services/device-data-source.service";
import { DeleteIotDeviceUseCase } from "../application/use-cases/delete-iot-device/delete-iot-device";
import { GetDeviceMonitoringUseCase } from "../application/use-cases/get-device-monitoring/get-device-monitoring";
import { GetDeviceObservedExperimentsUseCase } from "../application/use-cases/get-device-observed-experiments/get-device-observed-experiments";
import { GetIotDeviceActivityUseCase } from "../application/use-cases/get-iot-device-activity/get-iot-device-activity";
import { GetIotDeviceFirmwareHistoryUseCase } from "../application/use-cases/get-iot-device-firmware-history/get-iot-device-firmware-history";
import { GetIotDeviceUseCase } from "../application/use-cases/get-iot-device/get-iot-device";
import { IssueIotCredentialsUseCase } from "../application/use-cases/issue-iot-credentials/issue-iot-credentials";
import { ListIotDevicesUseCase } from "../application/use-cases/list-iot-devices/list-iot-devices";
import { ReinstateIotDeviceUseCase } from "../application/use-cases/reinstate-iot-device/reinstate-iot-device";
import { RetireIotDeviceUseCase } from "../application/use-cases/retire-iot-device/retire-iot-device";
import { RevokeIotCredentialsUseCase } from "../application/use-cases/revoke-iot-credentials/revoke-iot-credentials";
import { RotateIotCredentialsUseCase } from "../application/use-cases/rotate-iot-credentials/rotate-iot-credentials";
import { SetIotDeviceBenchReferenceUseCase } from "../application/use-cases/set-iot-device-bench-reference/set-iot-device-bench-reference";
import { UpdateIotDeviceUseCase } from "../application/use-cases/update-iot-device/update-iot-device";
import type { DeviceReads } from "../core/ports/device-reads.port";
import { IOT_SERVING_STORE_PORT } from "../core/ports/serving-store.port";
import type { ServingStorePort } from "../core/ports/serving-store.port";
import { IotCalibrationRunRepository } from "../core/repositories/iot-calibration-run.repository";

const RETURNED_THING = {
  thingName: "ambyte_TEST-SERIAL",
  thingArn: "arn:aws:iot:eu-central-1:000000000000:thing/ambyte_TEST-SERIAL",
  created: true,
};

describe("IotDeviceController", () => {
  const testApp = TestHarness.App;
  let userId: string;
  let awsAdapter: AwsAdapter;
  let databricksAdapter: DatabricksAdapter;

  const registerBody = { serialNumber: "AA:BB:CC:DD:EE:FF", name: "Sensor", deviceType: "ambyte" };

  beforeAll(async () => {
    await testApp.setup({ mock: { AnalyticsAdapter: true } });
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    userId = await testApp.createTestUser({ name: "Owner" });
    awsAdapter = testApp.module.get(AwsAdapter);
    databricksAdapter = testApp.module.get(DatabricksAdapter);
    vi.spyOn(awsAdapter, "createThing").mockResolvedValue(success(RETURNED_THING));
    vi.spyOn(awsAdapter, "deleteThing").mockResolvedValue(success(undefined));
    vi.spyOn(awsAdapter, "listThingPrincipals").mockResolvedValue(success([]));
    vi.spyOn(awsAdapter, "getCognitoIdentityId").mockResolvedValue(
      success("eu-central-1:identity-1"),
    );
    vi.spyOn(awsAdapter, "attachThingPrincipal").mockResolvedValue(success(undefined));
    vi.spyOn(awsAdapter, "searchThingsConnectivity").mockResolvedValue(success(new Map()));
  });

  afterEach(() => {
    vi.restoreAllMocks();
    testApp.afterEach();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  describe("registerIotDevice", () => {
    it("registers a device (201)", async () => {
      const response: SuperTestResponse<IotDevice> = await testApp
        .post(testApp.resolveOrpcPath(contract.iot.registerIotDevice))
        .withAuth(userId)
        .send(registerBody)
        .expect(StatusCodes.CREATED);

      expect(response.body.thingName).toBe("ambyte_AA:BB:CC:DD:EE:FF");
      expect(response.body.thingArn).toBeNull();
      expect(response.body.status).toBe("registered");
    });

    it("gives a member who registers a device into their organization Can edit on it", async () => {
      const ownerId = await testApp.createTestUser({ name: "Org Owner" });
      const organizationId = await testApp.createOrganization();
      await testApp.addOrganizationMember(organizationId, ownerId, "owner");
      await testApp.addOrganizationMember(organizationId, userId, "member");

      const registered: SuperTestResponse<IotDevice> = await testApp
        .post(testApp.resolveOrpcPath(contract.iot.registerIotDevice))
        .withAuth(userId)
        .send({ ...registerBody, organizationId })
        .expect(StatusCodes.CREATED);

      const detail: SuperTestResponse<IotDeviceDetail> = await testApp
        .get(testApp.resolveOrpcPath(contract.iot.getIotDevice, { deviceId: registered.body.id }))
        .withAuth(userId)
        .expect(StatusCodes.OK);
      expect(detail.body.capabilities.canManage).toBe(true);
    });

    it("returns 401 when unauthenticated", async () => {
      await testApp
        .post(testApp.resolveOrpcPath(contract.iot.registerIotDevice))
        .withoutAuth()
        .send(registerBody)
        .expect(StatusCodes.UNAUTHORIZED);
    });

    it("returns 400 for an invalid body", async () => {
      await testApp
        .post(testApp.resolveOrpcPath(contract.iot.registerIotDevice))
        .withAuth(userId)
        .send({ name: "missing required fields" })
        .expect(StatusCodes.BAD_REQUEST);
    });

    it("returns 409 for a duplicate serial number", async () => {
      await testApp
        .post(testApp.resolveOrpcPath(contract.iot.registerIotDevice))
        .withAuth(userId)
        .send(registerBody)
        .expect(StatusCodes.CREATED);

      await testApp
        .post(testApp.resolveOrpcPath(contract.iot.registerIotDevice))
        .withAuth(userId)
        .send(registerBody)
        .expect(StatusCodes.CONFLICT);
    });
  });

  describe("lookupIotDevice", () => {
    const lookupPath = (query: { deviceType: string; serialNumber: string }) =>
      `${testApp.resolveOrpcPath(contract.iot.lookupIotDevice)}?${new URLSearchParams(query).toString()}`;

    it("finds a device the caller can see by family and serial, ignoring separators and case (200)", async () => {
      const device = await testApp.createIotDevice({
        createdBy: userId,
        deviceType: "minipar",
        serialNumber: "A4:CF:12:AA:93:B0",
        thingArn: null,
      });

      const response: SuperTestResponse<{ device: IotDevice | null }> = await testApp
        .get(lookupPath({ deviceType: "minipar", serialNumber: "a4cf12aa93b0" }))
        .withAuth(userId)
        .expect(StatusCodes.OK);

      expect(response.body.device?.id).toBe(device.id);
      expect(response.body.device?.thingArn).toBeNull();
    });

    it("answers a MultispeQ's four bytes with the devices they fit and no device (200)", async () => {
      const device = await testApp.createIotDevice({
        createdBy: userId,
        deviceType: "multispeq",
        serialNumber: "11:22:A0:B1:C2:D3",
      });
      const outsiderId = await testApp.createTestUser({ name: "Outsider" });
      await testApp.createIotDevice({
        createdBy: outsiderId,
        deviceType: "multispeq",
        serialNumber: "A0:B1:C2:D3:E4:F5",
        organizationId: await testApp.createOrganization(),
      });

      const response: SuperTestResponse<{ device: IotDevice | null; fits?: IotDevice[] }> =
        await testApp
          .get(lookupPath({ deviceType: "multispeq", serialNumber: "A0:B1:C2:D3" }))
          .withAuth(userId)
          .expect(StatusCodes.OK);

      expect(response.body.device).toBeNull();
      expect(response.body.fits?.map((fit) => fit.id)).toEqual([device.id]);
    });

    it("answers an unmatched MiniPAR with the visible ones under a typed serial and no device (200)", async () => {
      const typed = await testApp.createIotDevice({
        createdBy: userId,
        deviceType: "minipar",
        serialNumber: "MP-0042",
      });
      const outsiderId = await testApp.createTestUser({ name: "Outsider" });
      await testApp.createIotDevice({
        createdBy: outsiderId,
        deviceType: "minipar",
        serialNumber: "MP-0043",
        organizationId: await testApp.createOrganization(),
      });

      const response: SuperTestResponse<{
        device: IotDevice | null;
        uncomparable?: IotDevice[];
      }> = await testApp
        .get(lookupPath({ deviceType: "minipar", serialNumber: "A4:CF:12:6B:3E:01" }))
        .withAuth(userId)
        .expect(StatusCodes.OK);

      expect(response.body.device).toBeNull();
      expect(response.body.uncomparable?.map((device) => device.id)).toEqual([typed.id]);
    });

    it("is not read as a device id by the {deviceId} route", async () => {
      await testApp
        .get(lookupPath({ deviceType: "minipar", serialNumber: "A4:CF" }))
        .withAuth(userId)
        .expect(StatusCodes.OK);
    });

    it("returns 400 for a serial with no letter or digit", async () => {
      await testApp
        .get(lookupPath({ deviceType: "minipar", serialNumber: "::" }))
        .withAuth(userId)
        .expect(StatusCodes.BAD_REQUEST);
    });

    it("returns 401 when unauthenticated", async () => {
      await testApp
        .get(lookupPath({ deviceType: "minipar", serialNumber: "A4:CF" }))
        .withoutAuth()
        .expect(StatusCodes.UNAUTHORIZED);
    });
  });

  describe("reason codes in production", () => {
    beforeEach(() => {
      vi.stubEnv("NODE_ENV", "production");
    });

    afterEach(() => {
      vi.unstubAllEnvs();
    });

    it("refuses another spelling of a serial the organization holds with SERIAL_ALREADY_REGISTERED (409)", async () => {
      await testApp
        .post(testApp.resolveOrpcPath(contract.iot.registerIotDevice))
        .withAuth(userId)
        .send(registerBody)
        .expect(StatusCodes.CREATED);

      const response: SuperTestResponse<{ message: string; data?: unknown }> = await testApp
        .post(testApp.resolveOrpcPath(contract.iot.registerIotDevice))
        .withAuth(userId)
        .send({ ...registerBody, serialNumber: "aabbccddeeff" })
        .expect(StatusCodes.CONFLICT);

      expect(response.body.data).toEqual({
        code: "SERIAL_ALREADY_REGISTERED",
        details: { serialNumber: "aabbccddeeff" },
      });
    });

    it("refuses a serial another organization holds with SERIAL_IN_OTHER_ORGANIZATION (409)", async () => {
      const otherId = await testApp.createTestUser({ name: "Rival Lab Owner" });
      await testApp.createIotDevice({
        createdBy: otherId,
        serialNumber: registerBody.serialNumber,
      });

      const response: SuperTestResponse<{ message: string; data?: unknown }> = await testApp
        .post(testApp.resolveOrpcPath(contract.iot.registerIotDevice))
        .withAuth(userId)
        .send(registerBody)
        .expect(StatusCodes.CONFLICT);

      expect(response.body.message).toContain("another organization");
      expect(response.body.message).not.toContain("Rival");
      expect(response.body.data).toEqual({
        code: "SERIAL_IN_OTHER_ORGANIZATION",
        details: { serialNumber: registerBody.serialNumber },
      });
    });

    it("lists a bulk row another organization holds with SERIAL_IN_OTHER_ORGANIZATION (200)", async () => {
      const otherId = await testApp.createTestUser({ name: "Rival Lab Owner" });
      await testApp.createIotDevice({ createdBy: otherId, serialNumber: "S-1" });

      const response: SuperTestResponse<BulkRegisterIotDevicesResult> = await testApp
        .post(testApp.resolveOrpcPath(contract.iot.bulkRegisterIotDevices))
        .withAuth(userId)
        .send({ devices: [{ serialNumber: "S-1" }], deviceType: "ambyte" })
        .expect(StatusCodes.OK);

      expect(response.body.devices[0].error).not.toContain("Rival");
      expect(response.body.devices[0].reason).toEqual({
        code: "SERIAL_IN_OTHER_ORGANIZATION",
        details: { serialNumber: "S-1" },
      });
    });

    it("refuses credentials for a MiniPAR with FAMILY_NEVER_CONNECTS (400)", async () => {
      const device = await testApp.createIotDevice({
        createdBy: userId,
        deviceType: "minipar",
        thingArn: null,
      });

      const response: SuperTestResponse<{ message: string; data?: unknown }> = await testApp
        .post(testApp.resolveOrpcPath(contract.iot.issueIotCredentials, { deviceId: device.id }))
        .withAuth(userId)
        .send({})
        .expect(StatusCodes.BAD_REQUEST);

      expect(response.body.data).toEqual({
        code: "FAMILY_NEVER_CONNECTS",
        details: { productName: "MiniPAR" },
      });
    });

    it("refuses deleting a device with runs with DEVICE_HAS_CALIBRATION_RUNS (409)", async () => {
      const device = await testApp.createIotDevice({ createdBy: userId, deviceType: "minipar" });
      const definition = await testApp.createCalibrationDefinition({
        name: "PAR slope",
        createdBy: userId,
      });
      const run = await testApp.module.get(IotCalibrationRunRepository).create({
        definitionId: definition.id,
        definitionVersionId: null,
        deviceId: device.id,
        requestedBy: userId,
        inputSource: "external_bench",
        status: "computed",
      });
      expect(run.isSuccess()).toBe(true);

      const response: SuperTestResponse<{ message: string; data?: unknown }> = await testApp
        .delete(testApp.resolveOrpcPath(contract.iot.deleteIotDevice, { deviceId: device.id }))
        .withAuth(userId)
        .expect(StatusCodes.CONFLICT);

      expect(response.body.message).toContain("Retire it instead");
      expect(response.body.data).toEqual({
        code: "DEVICE_HAS_CALIBRATION_RUNS",
        details: { runCount: 1 },
      });
    });
  });

  // The Ambyte flash GUI registers, issues credentials and onboards, in that order, and
  // reads the thing name from the register response.
  describe("the Ambyte flash GUI's order", () => {
    const ENDPOINT = "abc123-ats.iot.eu-central-1.amazonaws.com";
    const CERT = {
      certificateId: "cert-gw",
      certificateArn: "arn:aws:iot:eu-central-1:000000000000:cert/cert-gw",
      certificatePem: "PEM",
      publicKey: "PUB",
      privateKey: "KEY",
    };

    it("registers, issues and onboards one Ambyte under the thing name registration returned", async () => {
      const createThing = vi.spyOn(awsAdapter, "createThing").mockImplementation((input) =>
        Promise.resolve(
          success({
            thingName: input.thingName,
            thingArn: `arn:aws:iot:eu-central-1:000000000000:thing/${input.thingName}`,
            created: true,
          }),
        ),
      );
      const attachPrincipal = vi
        .spyOn(awsAdapter, "attachThingPrincipal")
        .mockResolvedValue(success(undefined));
      vi.spyOn(awsAdapter, "createDeviceCertificate").mockResolvedValue(success(CERT));
      vi.spyOn(awsAdapter, "attachDevicePolicies").mockResolvedValue(success(undefined));
      vi.spyOn(awsAdapter, "getIotDataEndpoint").mockResolvedValue(success(ENDPOINT));
      const { experiment } = await testApp.createExperiment({ name: "Canopy", userId });

      const registered: SuperTestResponse<IotDevice> = await testApp
        .post(testApp.resolveOrpcPath(contract.iot.registerIotDevice))
        .withAuth(userId)
        .send({ serialNumber: "E8:F6:0A:B1:1D:D4", deviceType: "ambyte" })
        .expect(StatusCodes.CREATED);
      const thingName = registered.body.thingName;

      expect(thingName).toBe("ambyte_E8:F6:0A:B1:1D:D4");
      expect(createThing).not.toHaveBeenCalled();

      const deviceId = registered.body.id;
      const issued: SuperTestResponse<typeof CERT> = await testApp
        .post(testApp.resolveOrpcPath(contract.iot.issueIotCredentials, { deviceId }))
        .withAuth(userId)
        .send({})
        .expect(StatusCodes.CREATED);

      expect(issued.body.privateKey).toBe("KEY");
      expect(createThing).toHaveBeenCalledWith(expect.objectContaining({ thingName }));
      expect(attachPrincipal).toHaveBeenCalledWith(thingName, CERT.certificateArn);

      const onboarded: SuperTestResponse<DeviceOnboardingConfig> = await testApp
        .post(testApp.resolveOrpcPath(contract.iot.onboardDevice, { deviceId }))
        .withAuth(userId)
        .send({ experimentIds: [experiment.id] })
        .expect(StatusCodes.OK);

      expect(onboarded.body.thingName).toBe(thingName);
      expect(onboarded.body.endpoint).toBe(ENDPOINT);
      expect(onboarded.body.experiments[0].topicPrefix).toBe(
        `experiment/data_ingest/v1/${experiment.id}/ambyte`,
      );
    });
  });

  describe("bulkRegisterIotDevices", () => {
    const bulkPath = () => testApp.resolveOrpcPath(contract.iot.bulkRegisterIotDevices);

    async function bulkRegister(
      body: object,
    ): Promise<SuperTestResponse<BulkRegisterIotDevicesResult>> {
      return testApp.post(bulkPath()).withAuth(userId).send(body).expect(StatusCodes.OK);
    }

    it("registers every serial and reports per-device results", async () => {
      const response = await bulkRegister({
        devices: [{ serialNumber: "S-1" }, { serialNumber: "S-2", name: "Second" }],
        deviceType: "ambyte",
      });

      expect(response.body.devices).toHaveLength(2);
      for (const row of response.body.devices) {
        expect(row.error).toBeNull();
        expect(row.device?.thingName).toBe(`ambyte_${row.serialNumber}`);
      }
      expect(response.body.groupId).toBeNull();
      expect(response.body.groupError).toBeNull();
    });

    it("continues past a duplicate serial and reports it inline", async () => {
      await testApp
        .post(testApp.resolveOrpcPath(contract.iot.registerIotDevice))
        .withAuth(userId)
        .send({ serialNumber: "S-1", deviceType: "ambyte" })
        .expect(StatusCodes.CREATED);

      const response = await bulkRegister({
        devices: [{ serialNumber: "S-1" }, { serialNumber: "S-2" }],
        deviceType: "ambyte",
      });

      const [first, second] = response.body.devices;
      expect(first.device).toBeNull();
      expect(first.error).toContain("already registered");
      expect(second.device).not.toBeNull();
      expect(second.error).toBeNull();
    });

    it("creates a group around the batch when asked", async () => {
      const response = await bulkRegister({
        devices: [{ serialNumber: "S-1" }, { serialNumber: "S-2" }],
        deviceType: "ambyte",
        group: { name: "Fresh batch" },
      });

      const groupId = response.body.groupId;
      expect(groupId).not.toBeNull();
      expect(response.body.groupError).toBeNull();

      const members: SuperTestResponse<{ deviceId: string }[]> = await testApp
        .get(
          testApp.resolveOrpcPath(contract.iot.listIotDeviceGroupMembers, {
            groupId: groupId ?? "",
          }),
        )
        .withAuth(userId)
        .expect(StatusCodes.OK);
      expect(members.body).toHaveLength(2);
    });

    it("adds the batch to an existing group", async () => {
      const group: SuperTestResponse<{ id: string }> = await testApp
        .post(testApp.resolveOrpcPath(contract.iot.createIotDeviceGroup))
        .withAuth(userId)
        .send({ name: "Existing" })
        .expect(StatusCodes.CREATED);

      const response = await bulkRegister({
        devices: [{ serialNumber: "S-9" }],
        deviceType: "ambyte",
        group: { groupId: group.body.id },
      });

      expect(response.body.groupId).toBe(group.body.id);
      expect(response.body.groupError).toBeNull();
    });

    it("reports group trouble without failing the registrations", async () => {
      const response = await bulkRegister({
        devices: [{ serialNumber: "S-1" }],
        deviceType: "ambyte",
        group: { groupId: faker.string.uuid() },
      });

      expect(response.body.devices[0].device).not.toBeNull();
      expect(response.body.groupId).toBeNull();
      expect(response.body.groupError).toBe("Device group not found");
    });

    it("rejects duplicate serials within one batch (400)", async () => {
      await testApp
        .post(bulkPath())
        .withAuth(userId)
        .send({
          devices: [{ serialNumber: "S-1" }, { serialNumber: "S-1" }],
          deviceType: "ambyte",
        })
        .expect(StatusCodes.BAD_REQUEST);
    });

    it("rejects the mobile family like the single register (400)", async () => {
      await testApp
        .post(bulkPath())
        .withAuth(userId)
        .send({ devices: [{ serialNumber: "S-1" }], deviceType: "mobile" })
        .expect(StatusCodes.BAD_REQUEST);
    });
  });

  describe("ensureMobileDevice", () => {
    const ensureBody = { installId: "9f2c1a2e-1111-4111-8111-111111111111", name: "iPhone 15" };

    it("creates on first call and returns the same active device on the second (200)", async () => {
      const first: SuperTestResponse<IotDevice> = await testApp
        .post(testApp.resolveOrpcPath(contract.iot.ensureMobileDevice))
        .withAuth(userId)
        .send(ensureBody)
        .expect(StatusCodes.OK);

      expect(first.body.deviceType).toBe("mobile");
      expect(first.body.status).toBe("active");
      expect(first.body.serialNumber).toBe(ensureBody.installId);

      const second: SuperTestResponse<IotDevice> = await testApp
        .post(testApp.resolveOrpcPath(contract.iot.ensureMobileDevice))
        .withAuth(userId)
        .send(ensureBody)
        .expect(StatusCodes.OK);

      expect(second.body.id).toBe(first.body.id);
    });

    // installId is the device's serial, not a minted uuid: a phone reports a
    // hardware id. It is bounded by length and the AWS IoT thing-attribute
    // charset, which is what CreateThing would otherwise 500 on.
    it("accepts a hardware-shaped install id (200)", async () => {
      const response: SuperTestResponse<IotDevice> = await testApp
        .post(testApp.resolveOrpcPath(contract.iot.ensureMobileDevice))
        .withAuth(userId)
        .send({ installId: "9774d56d682e549c" })
        .expect(StatusCodes.OK);

      expect(response.body.serialNumber).toBe("9774d56d682e549c");
    });

    it("rejects an install id outside the thing-attribute charset (400)", async () => {
      await testApp
        .post(testApp.resolveOrpcPath(contract.iot.ensureMobileDevice))
        .withAuth(userId)
        .send({ installId: "not a serial!" })
        .expect(StatusCodes.BAD_REQUEST);
    });

    it("rejects an empty install id (400)", async () => {
      await testApp
        .post(testApp.resolveOrpcPath(contract.iot.ensureMobileDevice))
        .withAuth(userId)
        .send({ installId: "" })
        .expect(StatusCodes.BAD_REQUEST);
    });

    it("returns 409 when another user holds the install id", async () => {
      await testApp
        .post(testApp.resolveOrpcPath(contract.iot.ensureMobileDevice))
        .withAuth(userId)
        .send(ensureBody)
        .expect(StatusCodes.OK);

      const otherUser = await testApp.createTestUser({ name: "Other" });
      await testApp
        .post(testApp.resolveOrpcPath(contract.iot.ensureMobileDevice))
        .withAuth(otherUser)
        .send(ensureBody)
        .expect(StatusCodes.CONFLICT);
    });
  });

  describe("listIotDevices", () => {
    it("lists the user's devices (200)", async () => {
      const { searchVector: _searchVector, ...device } = await testApp.createIotDevice({
        createdBy: userId,
      });

      const response: SuperTestResponse<IotDeviceList> = await testApp
        .get(testApp.resolveOrpcPath(contract.iot.listIotDevices))
        .withAuth(userId)
        .expect(StatusCodes.OK);

      expect(Array.isArray(response.body)).toBe(true);
      expect(response.body).toEqual([
        {
          ...device,
          createdAt: device.createdAt.toISOString(),
          updatedAt: device.updatedAt.toISOString(),
          connectivity: null,
          boundExperimentCount: 0,
          organizationName: null,
        },
      ]);
    });

    it("names each device's organization, whole or in pages, and leaves a personal one unnamed", async () => {
      const organizationId = await testApp.createOrganization("Plant Sensing Lab");
      await testApp.addOrganizationMember(organizationId, userId);
      const lab = await testApp.createIotDevice({ createdBy: userId, organizationId });
      const personal = await testApp.createIotDevice({ createdBy: userId });
      const names = (devices: IotDeviceList) =>
        Object.fromEntries(devices.map(({ id, organizationName }) => [id, organizationName]));

      const whole: SuperTestResponse<IotDeviceList> = await testApp
        .get(testApp.resolveOrpcPath(contract.iot.listIotDevices))
        .withAuth(userId)
        .expect(StatusCodes.OK);
      const filtered: SuperTestResponse<IotDeviceList> = await testApp
        .get(testApp.resolveOrpcPath(contract.iot.listIotDevices))
        .query({ benchReference: "unmarked" })
        .withAuth(userId)
        .expect(StatusCodes.OK);
      const paged: SuperTestResponse<IotDevicePaginatedList> = await testApp
        .get(testApp.resolveOrpcPath(contract.iot.listIotDevices))
        .query({ page: 1 })
        .withAuth(userId)
        .expect(StatusCodes.OK);

      const expected = { [lab.id]: "Plant Sensing Lab", [personal.id]: null };
      expect(names(whole.body)).toEqual(expected);
      expect(names(filtered.body)).toEqual(expected);
      expect(names(paged.body.items)).toEqual(expected);
    });

    it("returns the paged envelope and parses repeated filters and structured sort", async () => {
      await testApp.createIotDevice({
        createdBy: userId,
        status: "active",
        deviceType: "multispeq",
        name: "MSQ-2",
      });
      await testApp.createIotDevice({
        createdBy: userId,
        status: "revoked",
        deviceType: "multispeq",
        name: "MSQ-2 revoked",
      });
      const response: SuperTestResponse<IotDevicePaginatedList> = await testApp
        .get(testApp.resolveOrpcPath(contract.iot.listIotDevices))
        .query({
          page: 1,
          search: "MSQ-2",
          family: "multispeq",
          status: ["onboarded", "provisioned"],
          "sort[0][field]": "name",
          "sort[0][direction]": "asc",
        })
        .withAuth(userId)
        .expect(StatusCodes.OK);
      expect(response.body).toMatchObject({
        page: 1,
        pageSize: 20,
        totalPages: 1,
        totalCount: 1,
        statusCounts: { registered: 0, provisioned: 1, onboarded: 0, revoked: 1, retired: 0 },
      });
      expect(response.body.items).toHaveLength(1);
      expect(response.body.items[0].createdAt).toEqual(expect.any(String));
    });

    it("filters on the bench reference mark", async () => {
      const reference = await testApp.createIotDevice({
        createdBy: userId,
        benchReferenceBy: userId,
      });
      const underTest = await testApp.createIotDevice({ createdBy: userId });

      const marked: SuperTestResponse<IotDevicePaginatedList> = await testApp
        .get(testApp.resolveOrpcPath(contract.iot.listIotDevices))
        .query({ page: 1, benchReference: "marked" })
        .withAuth(userId)
        .expect(StatusCodes.OK);
      const unmarked: SuperTestResponse<IotDevicePaginatedList> = await testApp
        .get(testApp.resolveOrpcPath(contract.iot.listIotDevices))
        .query({ page: 1, benchReference: "unmarked" })
        .withAuth(userId)
        .expect(StatusCodes.OK);
      const either: SuperTestResponse<IotDevicePaginatedList> = await testApp
        .get(testApp.resolveOrpcPath(contract.iot.listIotDevices))
        .query({ page: 1, benchReference: ["marked", "unmarked"] })
        .withAuth(userId)
        .expect(StatusCodes.OK);

      expect(marked.body.items.map((device) => device.id)).toEqual([reference.id]);
      expect(marked.body.items[0].benchReferenceBy).toBe(userId);
      expect(unmarked.body.items.map((device) => device.id)).toEqual([underTest.id]);
      expect(either.body.totalCount).toBe(2);
    });

    it("returns 401 when unauthenticated", async () => {
      await testApp
        .get(testApp.resolveOrpcPath(contract.iot.listIotDevices))
        .withoutAuth()
        .expect(StatusCodes.UNAUTHORIZED);
    });

    it("returns 500 when the list use case fails", async () => {
      vi.spyOn(testApp.module.get(ListIotDevicesUseCase), "execute").mockResolvedValue(
        failure(AppError.internal("db unavailable")),
      );

      await testApp
        .get(testApp.resolveOrpcPath(contract.iot.listIotDevices))
        .withAuth(userId)
        .expect(StatusCodes.INTERNAL_SERVER_ERROR);
    });
  });

  describe("getIotDevice / deleteIotDevice", () => {
    it("gets the user's device (200) with the owner's full capabilities", async () => {
      const device = await testApp.createIotDevice({ createdBy: userId });
      const path = testApp.resolveOrpcPath(contract.iot.getIotDevice, { deviceId: device.id });

      const response: SuperTestResponse<IotDeviceDetail> = await testApp
        .get(path)
        .withAuth(userId)
        .expect(StatusCodes.OK);

      expect(response.body.id).toBe(device.id);
      // The owner of the device's org holds every action through that role, and no
      // grant of their own, so there is nothing for them to leave. Owning the
      // organization is also the authority to move the device out of it.
      expect(response.body.capabilities).toEqual({
        canContribute: true,
        canUpdate: true,
        canManage: true,
        canShare: true,
        canLeave: false,
        canTransfer: true,
      });
    });

    it("names the owning organization and offers its admin the transfer", async () => {
      const organizationId = await testApp.createOrganization("Plant Sensing Lab");
      const admin = await testApp.createTestUser({});
      await testApp.addOrganizationMember(organizationId, admin, "admin");
      const device = await testApp.createIotDevice({ createdBy: admin, organizationId });
      const path = testApp.resolveOrpcPath(contract.iot.getIotDevice, { deviceId: device.id });

      const response: SuperTestResponse<IotDeviceDetail> = await testApp
        .get(path)
        .withAuth(admin)
        .expect(StatusCodes.OK);

      expect(response.body.organizationName).toBe("Plant Sensing Lab");
      expect(response.body.capabilities.canTransfer).toBe(true);
    });

    it("offers a 'Can edit' grantee the transfer once nobody in the owning organization can act", async () => {
      const organizationId = await testApp.createOrganization();
      const device = await testApp.createIotDevice({ createdBy: userId, organizationId });
      const editor = await testApp.createTestUser({});
      await testApp.addResourceAdmin("device", device.id, editor);
      const path = testApp.resolveOrpcPath(contract.iot.getIotDevice, { deviceId: device.id });

      const response: SuperTestResponse<IotDeviceDetail> = await testApp
        .get(path)
        .withAuth(editor)
        .expect(StatusCodes.OK);

      expect(response.body.capabilities.canTransfer).toBe(true);
    });

    it("offers nobody the transfer of a phone's own device", async () => {
      const phone = await testApp.createIotDevice({ createdBy: userId, deviceType: "mobile" });
      const path = testApp.resolveOrpcPath(contract.iot.getIotDevice, { deviceId: phone.id });

      const response: SuperTestResponse<IotDeviceDetail> = await testApp
        .get(path)
        .withAuth(userId)
        .expect(StatusCodes.OK);

      expect(response.body.capabilities.canManage).toBe(true);
      expect(response.body.capabilities.canTransfer).toBe(false);
    });

    it("reports a 'Can view' grantee as read-only, with a grant of their own to leave", async () => {
      const device = await testApp.createIotDevice({ createdBy: userId });
      const viewer = await testApp.createTestUser({});
      await testApp.addResourceGrant({
        resourceType: "device",
        resourceId: device.id,
        granteeType: "user",
        granteeId: viewer,
        role: "viewer",
      });
      const path = testApp.resolveOrpcPath(contract.iot.getIotDevice, { deviceId: device.id });

      const response: SuperTestResponse<IotDeviceDetail> = await testApp
        .get(path)
        .withAuth(viewer)
        .expect(StatusCodes.OK);

      // "Can view" on a device is read and nothing else: no rename, no delete, and
      // no certificate operations, all of which the credential routes gate on
      // `manage`. `canLeave` is what surfaces their own Leave affordance.
      expect(response.body.capabilities).toEqual({
        canContribute: false,
        canUpdate: false,
        canManage: false,
        canShare: false,
        canLeave: true,
        canTransfer: false,
      });
    });

    it("gives a 'Can edit' grantee full control, certificates included", async () => {
      const device = await testApp.createIotDevice({ createdBy: userId });
      const editor = await testApp.createTestUser({});
      await testApp.addResourceAdmin("device", device.id, editor);
      const path = testApp.resolveOrpcPath(contract.iot.getIotDevice, { deviceId: device.id });

      const response: SuperTestResponse<IotDeviceDetail> = await testApp
        .get(path)
        .withAuth(editor)
        .expect(StatusCodes.OK);

      // Deliberate and accepted: "Can edit" on a device confers `manage`, so the
      // grantee can delete the device and issue, rotate or revoke its real AWS
      // certificate on hardware they do not own.
      expect(response.body.capabilities.canManage).toBe(true);
      expect(response.body.capabilities.canShare).toBe(true);
      // Moving it out of the owner's organization is not theirs to do.
      expect(response.body.capabilities.canTransfer).toBe(false);
    });

    it("returns 403 for another user's private device", async () => {
      const otherUser = await testApp.createTestUser({});
      const device = await testApp.createIotDevice({ createdBy: otherUser });
      const path = testApp.resolveOrpcPath(contract.iot.getIotDevice, { deviceId: device.id });

      await testApp.get(path).withAuth(userId).expect(StatusCodes.FORBIDDEN);
    });

    it("names who marked the device as a bench reference, and when", async () => {
      const marker = await testApp.createTestUser({ name: "Ada Lovelace" });
      const device = await testApp.createIotDevice({ createdBy: userId, benchReferenceBy: marker });
      const path = testApp.resolveOrpcPath(contract.iot.getIotDevice, { deviceId: device.id });

      const response: SuperTestResponse<IotDeviceDetail> = await testApp
        .get(path)
        .withAuth(userId)
        .expect(StatusCodes.OK);

      expect(response.body.benchReferenceBy).toBe(marker);
      expect(response.body.benchReferenceAt).toBe(device.benchReferenceAt?.toISOString());
      expect(response.body.benchReferenceByName).toBe("Ada Lovelace");
    });

    it("anonymizes a marker whose profile is deactivated", async () => {
      const marker = await testApp.createTestUser({ name: "Ada Lovelace", activated: false });
      const device = await testApp.createIotDevice({ createdBy: userId, benchReferenceBy: marker });
      const path = testApp.resolveOrpcPath(contract.iot.getIotDevice, { deviceId: device.id });

      const response: SuperTestResponse<IotDeviceDetail> = await testApp
        .get(path)
        .withAuth(userId)
        .expect(StatusCodes.OK);

      expect(response.body.benchReferenceByName).toBe("Unknown User");
    });

    it("carries no marker for an unmarked device", async () => {
      const device = await testApp.createIotDevice({ createdBy: userId });
      const path = testApp.resolveOrpcPath(contract.iot.getIotDevice, { deviceId: device.id });

      const response: SuperTestResponse<IotDeviceDetail> = await testApp
        .get(path)
        .withAuth(userId)
        .expect(StatusCodes.OK);

      expect(response.body.benchReferenceAt).toBeNull();
      expect(response.body.benchReferenceBy).toBeNull();
      expect(response.body.benchReferenceByName).toBeUndefined();
    });

    it("deletes the user's device (204)", async () => {
      const device = await testApp.createIotDevice({ createdBy: userId });
      const path = testApp.resolveOrpcPath(contract.iot.deleteIotDevice, { deviceId: device.id });

      await testApp.delete(path).withAuth(userId).expect(StatusCodes.NO_CONTENT);
    });

    it("returns 403 when deleting another user's private device", async () => {
      const otherUser = await testApp.createTestUser({});
      const device = await testApp.createIotDevice({ createdBy: otherUser });
      const path = testApp.resolveOrpcPath(contract.iot.deleteIotDevice, { deviceId: device.id });

      await testApp.delete(path).withAuth(userId).expect(StatusCodes.FORBIDDEN);
    });
  });

  describe("updateIotDevice", () => {
    it("renames the device for someone who may manage it (200)", async () => {
      const device = await testApp.createIotDevice({ createdBy: userId, name: "Ambit Logger 01" });
      const path = testApp.resolveOrpcPath(contract.iot.updateIotDevice, { deviceId: device.id });

      const response: SuperTestResponse<IotDevice> = await testApp
        .patch(path)
        .withAuth(userId)
        .send({ name: "Ambit 01" })
        .expect(StatusCodes.OK);

      expect(response.body.id).toBe(device.id);
      expect(response.body.name).toBe("Ambit 01");
    });

    it("refuses a 'Can view' grantee and a stranger (403)", async () => {
      const device = await testApp.createIotDevice({ createdBy: userId, name: "Ambit 01" });
      const viewer = await testApp.createTestUser({});
      await testApp.addResourceGrant({
        resourceType: "device",
        resourceId: device.id,
        granteeType: "user",
        granteeId: viewer,
        role: "viewer",
      });
      const stranger = await testApp.createTestUser({ name: "Stranger" });
      const path = testApp.resolveOrpcPath(contract.iot.updateIotDevice, { deviceId: device.id });

      await testApp
        .patch(path)
        .withAuth(viewer)
        .send({ name: "Mine" })
        .expect(StatusCodes.FORBIDDEN);
      await testApp
        .patch(path)
        .withAuth(stranger)
        .send({ name: "Mine" })
        .expect(StatusCodes.FORBIDDEN);
    });

    it.each([
      ["no name", {}],
      ["an empty name", { name: "" }],
      ["a name longer than registration takes", { name: "a".repeat(256) }],
    ])("refuses a rename with %s (400)", async (_case, body) => {
      const device = await testApp.createIotDevice({ createdBy: userId, name: "Ambit 01" });
      const path = testApp.resolveOrpcPath(contract.iot.updateIotDevice, { deviceId: device.id });

      await testApp.patch(path).withAuth(userId).send(body).expect(StatusCodes.BAD_REQUEST);
    });
  });

  describe("getIotDeviceActivity", () => {
    it("returns the pipeline-computed last data arrival (200)", async () => {
      vi.spyOn(databricksAdapter, "getDeviceExperimentIds").mockResolvedValue(success([]));
      vi.spyOn(databricksAdapter, "getDeviceLastActivity").mockResolvedValue(
        success({ lastDataAt: "2026-08-13T09:00:00.000Z" }),
      );
      const device = await testApp.createIotDevice({ createdBy: userId });
      const path = testApp.resolveOrpcPath(contract.iot.getIotDeviceActivity, {
        deviceId: device.id,
      });

      const response: SuperTestResponse<{ lastDataAt: string | null }> = await testApp
        .get(path)
        .withAuth(userId)
        .expect(StatusCodes.OK);

      expect(response.body).toEqual({
        lastDataAt: "2026-08-13T09:00:00.000Z",
        pipelineUnavailable: false,
      });
    });

    it("degrades to a null lastDataAt when the warehouse is unavailable (200)", async () => {
      vi.spyOn(databricksAdapter, "getDeviceExperimentIds").mockResolvedValue(success([]));
      vi.spyOn(databricksAdapter, "getDeviceLastActivity").mockResolvedValue(
        failure(AppError.internal("warehouse down")),
      );
      const device = await testApp.createIotDevice({ createdBy: userId });
      const path = testApp.resolveOrpcPath(contract.iot.getIotDeviceActivity, {
        deviceId: device.id,
      });

      const response: SuperTestResponse<{ lastDataAt: string | null }> = await testApp
        .get(path)
        .withAuth(userId)
        .expect(StatusCodes.OK);

      expect(response.body).toEqual({ lastDataAt: null, pipelineUnavailable: true });
    });

    it("returns 403 for another user's private device", async () => {
      const otherUser = await testApp.createTestUser({});
      const device = await testApp.createIotDevice({ createdBy: otherUser });
      const path = testApp.resolveOrpcPath(contract.iot.getIotDeviceActivity, {
        deviceId: device.id,
      });

      await testApp.get(path).withAuth(userId).expect(StatusCodes.FORBIDDEN);
    });
  });

  describe("listDeviceObservedExperiments", () => {
    const RANGE = { from: "2026-07-15T00:00:00.000Z", to: "2026-08-14T00:00:00.000Z" };

    it("returns the experiments the warehouse saw the device feed (200)", async () => {
      const device = await testApp.createIotDevice({ createdBy: userId });
      const useCase = testApp.module.get(GetDeviceObservedExperimentsUseCase);
      vi.spyOn(useCase, "execute").mockResolvedValue(
        success([
          {
            experimentId: "11111111-1111-4111-8111-111111111111",
            count: 12,
            lastAt: "2026-08-14T00:00:00.000Z",
          },
        ]),
      );

      const response: SuperTestResponse<{ experiments: { experimentId: string | null }[] }> =
        await testApp
          .get(
            testApp.resolveOrpcPath(contract.iot.listDeviceObservedExperiments, {
              deviceId: device.id,
            }),
          )
          .withAuth(userId)
          .query(RANGE)
          .expect(StatusCodes.OK);

      expect(response.body.experiments[0].experimentId).toBe(
        "11111111-1111-4111-8111-111111111111",
      );
    });

    it("returns 403 for a viewer without device access", async () => {
      const device = await testApp.createIotDevice({ createdBy: userId });
      const stranger = await testApp.createTestUser({ name: "Stranger" });

      await testApp
        .get(
          testApp.resolveOrpcPath(contract.iot.listDeviceObservedExperiments, {
            deviceId: device.id,
          }),
        )
        .withAuth(stranger)
        .query(RANGE)
        .expect(StatusCodes.FORBIDDEN);
    });
  });

  describe("getDeviceFirmwareHistory", () => {
    const RANGE = {
      from: "2026-07-15T00:00:00.000Z",
      to: "2026-08-14T00:00:00.000Z",
      bucket: "day",
    };

    it("returns the reported versions (200)", async () => {
      const device = await testApp.createIotDevice({ createdBy: userId });
      const useCase = testApp.module.get(GetIotDeviceFirmwareHistoryUseCase);
      vi.spyOn(useCase, "execute").mockResolvedValue(
        success([
          {
            version: "1.3.0",
            firstSeen: "2026-08-01T00:00:00.000Z",
            lastSeen: "2026-08-14T00:00:00.000Z",
            count: 5,
          },
        ]),
      );

      const response: SuperTestResponse<{ versions: { version: string | null }[] }> = await testApp
        .get(
          testApp.resolveOrpcPath(contract.iot.getDeviceFirmwareHistory, { deviceId: device.id }),
        )
        .withAuth(userId)
        .query(RANGE)
        .expect(StatusCodes.OK);

      expect(response.body.versions[0].version).toBe("1.3.0");
    });

    it("returns 403 for a viewer without device access", async () => {
      const device = await testApp.createIotDevice({ createdBy: userId });
      const stranger = await testApp.createTestUser({ name: "Stranger" });

      await testApp
        .get(
          testApp.resolveOrpcPath(contract.iot.getDeviceFirmwareHistory, { deviceId: device.id }),
        )
        .withAuth(stranger)
        .query(RANGE)
        .expect(StatusCodes.FORBIDDEN);
    });

    it("answers a drifted schema as a server fault, logging the statement without its parameters", async () => {
      const device = await testApp.createIotDevice({ createdBy: userId });
      const errorSpy = vi.spyOn(Logger.prototype, "error").mockImplementation(() => undefined);

      // The access check does not read this column; the device lookup does.
      await testApp.database.execute(
        sql`ALTER TABLE iot_devices RENAME COLUMN thing_name TO thing_name_drifted`,
      );
      try {
        const response = await testApp
          .get(
            testApp.resolveOrpcPath(contract.iot.getDeviceFirmwareHistory, {
              deviceId: device.id,
            }),
          )
          .withAuth(userId)
          .query(RANGE)
          .expect(StatusCodes.INTERNAL_SERVER_ERROR);

        expect(response.body).toMatchObject({
          message: "The database could not complete the request",
          data: { code: "REPOSITORY_ERROR" },
        });
        expect(JSON.stringify(response.body)).not.toMatch(
          new RegExp(`select|iot_devices|thing_name|${device.id}`, "i"),
        );
        expect(errorSpy).toHaveBeenCalledWith(
          expect.objectContaining({
            errorCode: "REPOSITORY_ERROR",
            databaseCode: "42703",
            databaseMessage: 'column "thing_name" does not exist',
          }),
        );
        const logged = JSON.stringify(errorSpy.mock.calls);
        expect(logged).toContain('select \\"id\\", \\"thing_name\\"');
        expect(logged).not.toContain(device.id);
      } finally {
        await testApp.database.execute(
          sql`ALTER TABLE iot_devices RENAME COLUMN thing_name_drifted TO thing_name`,
        );
      }
    });
  });

  describe("getIotFleetMonitoring", () => {
    const RANGE = {
      from: "2026-08-13T00:00:00.000Z",
      to: "2026-08-13T12:00:00.000Z",
      bucket: "hour",
    };

    const mockFleetWarehouse = () => {
      vi.spyOn(databricksAdapter, "getDevicesLastActivity").mockResolvedValue(success(new Map()));
      vi.spyOn(databricksAdapter, "getDevicesThroughput").mockResolvedValue(success([]));
      vi.spyOn(databricksAdapter, "getDevicesLifecycleEvents").mockResolvedValue(success([]));
    };

    it("returns the fleet facts for the caller's devices (200)", async () => {
      mockFleetWarehouse();
      const device = await testApp.createIotDevice({ createdBy: userId });
      const path = testApp.resolveOrpcPath(contract.iot.getIotFleetMonitoring, {});

      const response: SuperTestResponse<{
        devices: { deviceId: string; lastDataAt: string | null }[];
        pipelineUnavailable: boolean;
      }> = await testApp.get(path).withAuth(userId).query(RANGE).expect(StatusCodes.OK);

      expect(response.body.devices).toEqual([{ deviceId: device.id, lastDataAt: null }]);
      expect(response.body.pipelineUnavailable).toBe(false);
    });

    it("keeps the static path out of the {deviceId} route: both resolve side by side", async () => {
      mockFleetWarehouse();
      const device = await testApp.createIotDevice({ createdBy: userId });

      // The literal segment "monitoring" must reach the fleet handler, never
      // be parsed as a device id by GET /devices/{deviceId}.
      await testApp
        .get("/api/v1/devices/monitoring")
        .withAuth(userId)
        .query(RANGE)
        .expect(StatusCodes.OK);
      await testApp
        .get(testApp.resolveOrpcPath(contract.iot.getIotDevice, { deviceId: device.id }))
        .withAuth(userId)
        .expect(StatusCodes.OK);
    });

    it("rejects a reversed range at the contract (400)", async () => {
      mockFleetWarehouse();
      const path = testApp.resolveOrpcPath(contract.iot.getIotFleetMonitoring, {});

      await testApp
        .get(path)
        .withAuth(userId)
        .query({ ...RANGE, from: RANGE.to, to: RANGE.from })
        .expect(StatusCodes.BAD_REQUEST);
    });

    it("returns 401 when unauthenticated", async () => {
      const path = testApp.resolveOrpcPath(contract.iot.getIotFleetMonitoring, {});

      await testApp.get(path).query(RANGE).expect(StatusCodes.UNAUTHORIZED);
    });

    it("reads the fleet facts from the store once the session user's store flag is on", async () => {
      const analyticsAdapter: MockAnalyticsAdapter = testApp.module.get(AnalyticsAdapter);
      analyticsAdapter.setFlag(FEATURE_FLAGS.STORE_EXPERIMENT_READS, true);
      const servingStore: ServingStorePort = testApp.module.get(IOT_SERVING_STORE_PORT);
      vi.spyOn(servingStore, "isConfigured").mockReturnValue(true);
      vi.spyOn(servingStore, "hasDeviceEventsLoaded").mockResolvedValue(success(true));
      const sourceFor = vi.spyOn(testApp.module.get(DeviceDataSourceService), "sourceFor");
      const store = vi.spyOn(servingStore, "getDevicesThroughput").mockResolvedValue(success([]));
      vi.spyOn(servingStore, "getDevicesLastActivity").mockResolvedValue(success(new Map()));
      vi.spyOn(servingStore, "getDevicesLifecycleEvents").mockResolvedValue(success([]));
      const warehouse = vi.spyOn(databricksAdapter, "getDevicesThroughput");
      await testApp.createIotDevice({ createdBy: userId });

      await testApp
        .get(testApp.resolveOrpcPath(contract.iot.getIotFleetMonitoring, {}))
        .withAuth(userId)
        .query(RANGE)
        .expect(StatusCodes.OK);

      expect(sourceFor).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: userId }));
      expect(store).toHaveBeenCalledOnce();
      expect(warehouse).not.toHaveBeenCalled();
    });
  });

  describe("getDeviceMonitoring", () => {
    const RANGE = {
      from: "2026-08-13T00:00:00.000Z",
      to: "2026-08-13T12:00:00.000Z",
      bucket: "hour",
    };

    const mockWarehouse = () => {
      vi.spyOn(databricksAdapter, "getDeviceExperimentIds").mockResolvedValue(success([]));
      vi.spyOn(databricksAdapter, "getDeviceLifecycleEvents").mockResolvedValue(
        success([
          {
            eventType: "connected",
            eventTimestamp: "2026-08-13T01:00:00.000Z",
            disconnectReason: null,
            sessionIdentifier: "s-1",
          },
          {
            eventType: "disconnected",
            eventTimestamp: "2026-08-13T03:00:00.000Z",
            disconnectReason: "CONNECTION_LOST",
            sessionIdentifier: "s-1",
          },
        ]),
      );
      vi.spyOn(databricksAdapter, "getDeviceThroughput").mockResolvedValue(
        success([{ bucketStart: "2026-08-13T01:00:00.000Z", experimentId: null, count: 12 }]),
      );
      vi.spyOn(databricksAdapter, "getDeviceBatterySeries").mockResolvedValue(success([]));
      vi.spyOn(databricksAdapter, "getDevicePayloadBreakdown").mockResolvedValue(success([]));
      vi.spyOn(databricksAdapter, "getDeviceMacroBreakdown").mockResolvedValue(success([]));
      vi.spyOn(databricksAdapter, "getDeviceFirmwareHistory").mockResolvedValue(success([]));
      vi.spyOn(databricksAdapter, "getDeviceRecentMeasurements").mockResolvedValue(success([]));
    };

    it("returns the full dashboard payload for one range (200)", async () => {
      mockWarehouse();
      const device = await testApp.createIotDevice({ createdBy: userId });
      const path = testApp.resolveOrpcPath(contract.iot.getDeviceMonitoring, {
        deviceId: device.id,
      });

      const response: SuperTestResponse<{
        bucket: string;
        sessions: unknown[];
        uptimePercent: number | null;
        truncated: boolean;
      }> = await testApp.get(path).withAuth(userId).query(RANGE).expect(StatusCodes.OK);

      expect(response.body.bucket).toBe("hour");
      expect(response.body.sessions).toHaveLength(1);
      expect(response.body.uptimePercent).not.toBeNull();
      expect(response.body.truncated).toBe(false);
    });

    it("fails loudly when the warehouse is down, the dashboard owns the error state (500)", async () => {
      vi.spyOn(databricksAdapter, "getDeviceExperimentIds").mockResolvedValue(success([]));
      vi.spyOn(databricksAdapter, "getDeviceLifecycleEvents").mockResolvedValue(
        failure(AppError.internal("warehouse down")),
      );
      vi.spyOn(databricksAdapter, "getDeviceThroughput").mockResolvedValue(success([]));
      vi.spyOn(databricksAdapter, "getDeviceBatterySeries").mockResolvedValue(success([]));
      vi.spyOn(databricksAdapter, "getDevicePayloadBreakdown").mockResolvedValue(success([]));
      vi.spyOn(databricksAdapter, "getDeviceMacroBreakdown").mockResolvedValue(success([]));
      vi.spyOn(databricksAdapter, "getDeviceFirmwareHistory").mockResolvedValue(success([]));
      vi.spyOn(databricksAdapter, "getDeviceRecentMeasurements").mockResolvedValue(success([]));
      const device = await testApp.createIotDevice({ createdBy: userId });
      const path = testApp.resolveOrpcPath(contract.iot.getDeviceMonitoring, {
        deviceId: device.id,
      });

      await testApp
        .get(path)
        .withAuth(userId)
        .query(RANGE)
        .expect(StatusCodes.INTERNAL_SERVER_ERROR);
    });

    it("rejects a reversed range at the contract (400)", async () => {
      mockWarehouse();
      const device = await testApp.createIotDevice({ createdBy: userId });
      const path = testApp.resolveOrpcPath(contract.iot.getDeviceMonitoring, {
        deviceId: device.id,
      });

      await testApp
        .get(path)
        .withAuth(userId)
        .query({ ...RANGE, from: RANGE.to, to: RANGE.from })
        .expect(StatusCodes.BAD_REQUEST);
    });

    it("returns 403 for another user's private device", async () => {
      mockWarehouse();
      const otherUser = await testApp.createTestUser({});
      const device = await testApp.createIotDevice({ createdBy: otherUser });
      const path = testApp.resolveOrpcPath(contract.iot.getDeviceMonitoring, {
        deviceId: device.id,
      });

      await testApp.get(path).withAuth(userId).query(RANGE).expect(StatusCodes.FORBIDDEN);
    });
  });

  describe("read source", () => {
    const WINDOW = { from: "2026-08-13T00:00:00.000Z", to: "2026-08-13T12:00:00.000Z" };

    interface DevicePageRead {
      name: string;
      route: AnyProcedureContract;
      query: Record<string, string>;
      read: keyof DeviceReads;
    }

    const devicePageReads: DevicePageRead[] = [
      {
        name: "last activity",
        route: contract.iot.getIotDeviceActivity,
        query: {},
        read: "getDeviceLastActivity",
      },
      {
        name: "observed experiments",
        route: contract.iot.listDeviceObservedExperiments,
        query: WINDOW,
        read: "getDeviceThroughput",
      },
      {
        name: "firmware history",
        route: contract.iot.getDeviceFirmwareHistory,
        query: { ...WINDOW, bucket: "day" },
        read: "getDeviceFirmwareHistory",
      },
      {
        name: "monitoring",
        route: contract.iot.getDeviceMonitoring,
        query: { ...WINDOW, bucket: "hour" },
        read: "getDeviceThroughput",
      },
    ];

    let warehouseQuery: MockInstance<DatabricksSqlService["executeSqlQuery"]>;
    let storeQuery: MockInstance<ServingStoreClientService["query"]>;

    beforeEach(() => {
      const emptyResult = { columns: [], rows: [], totalRows: 0, truncated: false };
      warehouseQuery = vi
        .spyOn(testApp.module.get(DatabricksSqlService), "executeSqlQuery")
        .mockResolvedValue(success(emptyResult));
      storeQuery = vi
        .spyOn(testApp.module.get(ServingStoreClientService), "query")
        .mockResolvedValue(success({ rows: [] }));
      const servingStore: ServingStorePort = testApp.module.get(IOT_SERVING_STORE_PORT);
      vi.spyOn(servingStore, "isConfigured").mockReturnValue(true);
      vi.spyOn(servingStore, "hasDeviceEventsLoaded").mockResolvedValue(success(true));
    });

    function readFromStore() {
      const analyticsAdapter: MockAnalyticsAdapter = testApp.module.get(AnalyticsAdapter);
      analyticsAdapter.setFlag(FEATURE_FLAGS.STORE_EXPERIMENT_READS, true);
    }

    it.each(devicePageReads)(
      "reads a device's $name from the store, with no warehouse round trip, once the store flag is on",
      async ({ route, query }) => {
        const device = await testApp.createIotDevice({ createdBy: userId });
        readFromStore();

        await testApp
          .get(testApp.resolveOrpcPath(route, { deviceId: device.id }))
          .withAuth(userId)
          .query(query)
          .expect(StatusCodes.OK);

        expect(storeQuery).toHaveBeenCalled();
        expect(warehouseQuery).not.toHaveBeenCalled();
      },
    );

    it.each(devicePageReads)(
      "reads a device's $name from the warehouse while the store flag is off",
      async ({ route, query }) => {
        const device = await testApp.createIotDevice({ createdBy: userId });

        await testApp
          .get(testApp.resolveOrpcPath(route, { deviceId: device.id }))
          .withAuth(userId)
          .query(query)
          .expect(StatusCodes.OK);

        expect(warehouseQuery).toHaveBeenCalled();
        expect(storeQuery).not.toHaveBeenCalled();
      },
    );

    it.each(devicePageReads)(
      "answers a device's $name from the warehouse when the store's read times out",
      async ({ route, query }) => {
        const device = await testApp.createIotDevice({ createdBy: userId });
        readFromStore();
        storeQuery.mockResolvedValue(
          failure(
            AppError.timeout("The store did not finish the read within 30 s", "STORE_TIMEOUT"),
          ),
        );

        const response: SuperTestResponse<{ pipelineUnavailable?: boolean }> = await testApp
          .get(testApp.resolveOrpcPath(route, { deviceId: device.id }))
          .withAuth(userId)
          .query(query)
          .expect(StatusCodes.OK);

        expect(storeQuery).toHaveBeenCalled();
        expect(warehouseQuery).toHaveBeenCalled();
        expect(response.body.pipelineUnavailable).not.toBe(true);
      },
    );

    it.each(devicePageReads)(
      "refuses a device's $name to a viewer without access before reading the store",
      async ({ route, query, read }) => {
        const owner = await testApp.createTestUser({ name: "Other" });
        const device = await testApp.createIotDevice({ createdBy: owner });
        readFromStore();
        const servingStore: ServingStorePort = testApp.module.get(IOT_SERVING_STORE_PORT);
        const storeRead = vi.spyOn(servingStore, read);

        await testApp
          .get(testApp.resolveOrpcPath(route, { deviceId: device.id }))
          .withAuth(userId)
          .query(query)
          .expect(StatusCodes.FORBIDDEN);

        expect(storeRead).not.toHaveBeenCalled();
        expect(storeQuery).not.toHaveBeenCalled();
      },
    );

    it.each(devicePageReads)(
      "reads a device's $name from the warehouse only in the experiments its viewer can read",
      async ({ route, query }) => {
        const owner = await testApp.createTestUser({ name: "Owner" });
        const device = await testApp.createIotDevice({ createdBy: owner });
        const { experiment: bound } = await testApp.createExperiment({
          name: "Bound",
          userId: owner,
        });
        const { experiment: hidden } = await testApp.createExperiment({
          name: "Hidden",
          userId: owner,
        });
        await testApp.database
          .insert(experimentDevices)
          .values({ experimentId: bound.id, deviceId: device.id, addedBy: owner });
        await testApp.addExperimentCollaborator(bound.id, userId);
        const claimed = {
          columns: [
            { name: "experiment_id", type_name: "string", type_text: "string", position: 0 },
          ],
          rows: [[bound.id], [hidden.id]],
          totalRows: 2,
          truncated: false,
        };
        const none = { columns: [], rows: [], totalRows: 0, truncated: false };
        warehouseQuery.mockImplementation((_schema, statement) =>
          Promise.resolve(success(statement.startsWith("SELECT DISTINCT") ? claimed : none)),
        );

        await testApp
          .get(testApp.resolveOrpcPath(route, { deviceId: device.id }))
          .withAuth(userId)
          .query(query)
          .expect(StatusCodes.OK);

        const statements = warehouseQuery.mock.calls.map(([, statement]) => statement);
        const sourceTable = (statement: string) =>
          /\bFROM\s+([\w.]+)/.exec(statement)?.[1]?.split(".").at(-1) ?? "";
        const isDiscovery = (statement: string) => statement.startsWith("SELECT DISTINCT");
        // Sessions come from the device's own connection events, which no experiment owns.
        const deviceTables = ["clean_device_lifecycle_events"];
        const measurementTables = ["clean_data"];
        for (const statement of statements) {
          expect([...deviceTables, ...measurementTables]).toContain(sourceTable(statement));
        }

        const measurementReads = statements.filter(
          (statement) =>
            !isDiscovery(statement) && measurementTables.includes(sourceTable(statement)),
        );
        expect(measurementReads).not.toHaveLength(0);
        for (const statement of measurementReads) {
          expect(statement).toContain(
            `(experiment_id IS NULL OR experiment_id IN ('${bound.id}'))`,
          );
        }
        expect(statements.filter((statement) => statement.includes(hidden.id))).toEqual([]);
      },
    );
  });

  describe("credential endpoints", () => {
    const CERT = {
      certificateId: "cert-1",
      certificateArn: "arn:aws:iot:eu-central-1:000000000000:cert/cert-1",
      certificatePem: "PEM",
      publicKey: "PUB",
      privateKey: "KEY",
    };

    it("issues credentials for a pending device (201)", async () => {
      vi.spyOn(awsAdapter, "createDeviceCertificate").mockResolvedValue(success(CERT));
      vi.spyOn(awsAdapter, "attachThingPrincipal").mockResolvedValue(success(undefined));
      vi.spyOn(awsAdapter, "attachDevicePolicies").mockResolvedValue(success(undefined));
      const device = await testApp.createIotDevice({ createdBy: userId });
      const path = testApp.resolveOrpcPath(contract.iot.issueIotCredentials, {
        deviceId: device.id,
      });

      const response: SuperTestResponse<typeof CERT> = await testApp
        .post(path)
        .withAuth(userId)
        .send({})
        .expect(StatusCodes.CREATED);

      expect(response.body.privateKey).toBe("KEY");
      expect(response.body.certificatePem).toBe("PEM");
    });

    it("revokes credentials for an active device (200)", async () => {
      vi.spyOn(awsAdapter, "setCertificateStatus").mockResolvedValue(success(undefined));
      vi.spyOn(awsAdapter, "detachThingPrincipal").mockResolvedValue(success(undefined));
      const device = await testApp.createIotDevice({
        createdBy: userId,
        status: "active",
        certificateId: "cert-1",
        certificateArn: "arn:aws:iot:eu-central-1:000000000000:cert/cert-1",
      });
      const path = testApp.resolveOrpcPath(contract.iot.revokeIotCredentials, {
        deviceId: device.id,
      });

      const response: SuperTestResponse<IotDevice> = await testApp
        .delete(path)
        .withAuth(userId)
        .expect(StatusCodes.OK);

      expect(response.body.status).toBe("revoked");
    });

    it("retires an active device, revoking and detaching its certificate on the way (200)", async () => {
      const certificateArn = "arn:aws:iot:eu-central-1:000000000000:cert/cert-retire";
      vi.spyOn(awsAdapter, "setCertificateStatus").mockResolvedValue(success(undefined));
      vi.spyOn(awsAdapter, "listThingPrincipals").mockResolvedValue(success([certificateArn]));
      const detachThingPrincipal = vi
        .spyOn(awsAdapter, "detachThingPrincipal")
        .mockResolvedValue(success(undefined));
      const device = await testApp.createIotDevice({
        createdBy: userId,
        status: "active",
        certificateId: "cert-retire",
        certificateArn,
      });
      const path = testApp.resolveOrpcPath(contract.iot.retireIotDevice, { deviceId: device.id });

      const response: SuperTestResponse<IotDevice> = await testApp
        .post(path)
        .withAuth(userId)
        .expect(StatusCodes.OK);

      expect(response.body.status).toBe("retired");
      expect(response.body.certificateId).toBeNull();
      expect(detachThingPrincipal).toHaveBeenCalledWith(device.thingName, certificateArn);
    });

    it("reinstates a retired device as registered (200)", async () => {
      const device = await testApp.createIotDevice({ createdBy: userId, status: "retired" });
      const path = testApp.resolveOrpcPath(contract.iot.reinstateIotDevice, {
        deviceId: device.id,
      });

      const response: SuperTestResponse<IotDevice> = await testApp
        .post(path)
        .withAuth(userId)
        .expect(StatusCodes.OK);

      expect(response.body.status).toBe("registered");
    });

    it("maps a refused retire and a refused reinstate through the error contract (400)", async () => {
      const retired = await testApp.createIotDevice({ createdBy: userId, status: "retired" });
      const active = await testApp.createIotDevice({ createdBy: userId, status: "active" });

      await testApp
        .post(testApp.resolveOrpcPath(contract.iot.retireIotDevice, { deviceId: retired.id }))
        .withAuth(userId)
        .expect(StatusCodes.BAD_REQUEST);
      await testApp
        .post(testApp.resolveOrpcPath(contract.iot.reinstateIotDevice, { deviceId: active.id }))
        .withAuth(userId)
        .expect(StatusCodes.BAD_REQUEST);
    });

    it("marks a device as a bench reference and removes the mark (200)", async () => {
      const analyticsAdapter: MockAnalyticsAdapter = testApp.module.get(AnalyticsAdapter);
      analyticsAdapter.setFlag(FEATURE_FLAGS.CALIBRATION, true);
      const device = await testApp.createIotDevice({ createdBy: userId });
      const path = testApp.resolveOrpcPath(contract.iot.markIotDeviceBenchReference, {
        deviceId: device.id,
      });

      const marked: SuperTestResponse<IotDevice> = await testApp
        .post(path)
        .withAuth(userId)
        .expect(StatusCodes.OK);
      const unmarked: SuperTestResponse<IotDevice> = await testApp
        .delete(path)
        .withAuth(userId)
        .expect(StatusCodes.OK);

      expect(marked.body.benchReferenceBy).toBe(userId);
      expect(marked.body.benchReferenceAt).toEqual(expect.any(String));
      expect(unmarked.body.benchReferenceBy).toBeNull();
      expect(unmarked.body.benchReferenceAt).toBeNull();
    });

    it("refuses to mark or unmark while calibration is flagged off (403)", async () => {
      const device = await testApp.createIotDevice({ createdBy: userId });
      const path = testApp.resolveOrpcPath(contract.iot.markIotDeviceBenchReference, {
        deviceId: device.id,
      });

      await testApp.post(path).withAuth(userId).expect(StatusCodes.FORBIDDEN);
      await testApp.delete(path).withAuth(userId).expect(StatusCodes.FORBIDDEN);
    });

    it("refuses to mark or unmark a phone, which cannot be calibrated (400)", async () => {
      const analyticsAdapter: MockAnalyticsAdapter = testApp.module.get(AnalyticsAdapter);
      analyticsAdapter.setFlag(FEATURE_FLAGS.CALIBRATION, true);
      const phone = await testApp.createIotDevice({ createdBy: userId, deviceType: "mobile" });
      const path = testApp.resolveOrpcPath(contract.iot.markIotDeviceBenchReference, {
        deviceId: phone.id,
      });

      const marked: SuperTestResponse<{ message: string; data?: unknown }> = await testApp
        .post(path)
        .withAuth(userId)
        .expect(StatusCodes.BAD_REQUEST);
      await testApp.delete(path).withAuth(userId).expect(StatusCodes.BAD_REQUEST);

      expect(marked.body.message).toContain("cannot be a bench reference");
    });

    it("refuses to retire or reinstate below manage (403)", async () => {
      const device = await testApp.createIotDevice({ createdBy: userId });
      const stranger = await testApp.createTestUser({ name: "Stranger" });

      await testApp
        .post(testApp.resolveOrpcPath(contract.iot.retireIotDevice, { deviceId: device.id }))
        .withAuth(stranger)
        .expect(StatusCodes.FORBIDDEN);
      await testApp
        .post(testApp.resolveOrpcPath(contract.iot.reinstateIotDevice, { deviceId: device.id }))
        .withAuth(stranger)
        .expect(StatusCodes.FORBIDDEN);
    });

    it("returns 401 when unauthenticated", async () => {
      const device = await testApp.createIotDevice({ createdBy: userId });
      const path = testApp.resolveOrpcPath(contract.iot.issueIotCredentials, {
        deviceId: device.id,
      });

      await testApp.post(path).send({}).expect(StatusCodes.UNAUTHORIZED);
    });

    it("rotates credentials for an active device (201)", async () => {
      vi.spyOn(awsAdapter, "createDeviceCertificate").mockResolvedValue(success(CERT));
      vi.spyOn(awsAdapter, "attachThingPrincipal").mockResolvedValue(success(undefined));
      vi.spyOn(awsAdapter, "attachDevicePolicies").mockResolvedValue(success(undefined));
      vi.spyOn(awsAdapter, "setCertificateStatus").mockResolvedValue(success(undefined));
      vi.spyOn(awsAdapter, "detachThingPrincipal").mockResolvedValue(success(undefined));
      const device = await testApp.createIotDevice({
        createdBy: userId,
        status: "active",
        certificateId: "cert-old",
        certificateArn: "arn:aws:iot:eu-central-1:000000000000:cert/cert-old",
      });
      const path = testApp.resolveOrpcPath(contract.iot.rotateIotCredentials, {
        deviceId: device.id,
      });

      const response: SuperTestResponse<typeof CERT> = await testApp
        .post(path)
        .withAuth(userId)
        .send({})
        .expect(StatusCodes.CREATED);

      expect(response.body.certificateId).toBe(CERT.certificateId);
      expect(response.body.privateKey).toBe("KEY");
    });

    it("returns 400 when rotating a device that is not active", async () => {
      const device = await testApp.createIotDevice({ createdBy: userId });
      const path = testApp.resolveOrpcPath(contract.iot.rotateIotCredentials, {
        deviceId: device.id,
      });

      await testApp.post(path).withAuth(userId).send({}).expect(StatusCodes.BAD_REQUEST);
    });

    it("returns 400 when issuing for a device that already has a certificate", async () => {
      const device = await testApp.createIotDevice({
        createdBy: userId,
        status: "active",
        certificateId: "cert-live",
        certificateArn: "arn:aws:iot:eu-central-1:000000000000:cert/cert-live",
      });
      const path = testApp.resolveOrpcPath(contract.iot.issueIotCredentials, {
        deviceId: device.id,
      });

      await testApp.post(path).withAuth(userId).send({}).expect(StatusCodes.BAD_REQUEST);
    });

    it("returns 400 when revoking a device without a certificate", async () => {
      const device = await testApp.createIotDevice({ createdBy: userId });
      const path = testApp.resolveOrpcPath(contract.iot.revokeIotCredentials, {
        deviceId: device.id,
      });

      await testApp.delete(path).withAuth(userId).expect(StatusCodes.BAD_REQUEST);
    });
  });

  describe("device action access", () => {
    const RANGE = {
      from: "2026-07-15T00:00:00.000Z",
      to: "2026-08-14T00:00:00.000Z",
      bucket: "day",
    };
    const stopped = failure(AppError.badRequest("Stopped after the guard"));

    // The mark routes also need calibration; the flag is not what this block tests.
    beforeEach(() => {
      const analyticsAdapter: MockAnalyticsAdapter = testApp.module.get(AnalyticsAdapter);
      analyticsAdapter.setFlag(FEATURE_FLAGS.CALIBRATION, true);
    });

    const routes = [
      {
        name: "see its details",
        row: "viewDetails",
        stub: () =>
          vi.spyOn(testApp.module.get(GetIotDeviceUseCase), "execute").mockResolvedValue(stopped),
        request: (deviceId: string, uid: string) =>
          testApp
            .get(testApp.resolveOrpcPath(contract.iot.getIotDevice, { deviceId }))
            .withAuth(uid),
      },
      {
        name: "see its activity",
        row: "viewMonitoring",
        stub: () =>
          vi
            .spyOn(testApp.module.get(GetIotDeviceActivityUseCase), "execute")
            .mockResolvedValue(stopped),
        request: (deviceId: string, uid: string) =>
          testApp
            .get(testApp.resolveOrpcPath(contract.iot.getIotDeviceActivity, { deviceId }))
            .withAuth(uid),
      },
      {
        name: "see the experiments it fed",
        row: "viewMonitoring",
        stub: () =>
          vi
            .spyOn(testApp.module.get(GetDeviceObservedExperimentsUseCase), "execute")
            .mockResolvedValue(stopped),
        request: (deviceId: string, uid: string) =>
          testApp
            .get(testApp.resolveOrpcPath(contract.iot.listDeviceObservedExperiments, { deviceId }))
            .withAuth(uid)
            .query({ from: RANGE.from, to: RANGE.to }),
      },
      {
        name: "see its monitoring",
        row: "viewMonitoring",
        stub: () =>
          vi
            .spyOn(testApp.module.get(GetDeviceMonitoringUseCase), "execute")
            .mockResolvedValue(stopped),
        request: (deviceId: string, uid: string) =>
          testApp
            .get(testApp.resolveOrpcPath(contract.iot.getDeviceMonitoring, { deviceId }))
            .withAuth(uid)
            .query(RANGE),
      },
      {
        name: "see its firmware history",
        row: "viewFirmwareHistory",
        stub: () =>
          vi
            .spyOn(testApp.module.get(GetIotDeviceFirmwareHistoryUseCase), "execute")
            .mockResolvedValue(stopped),
        request: (deviceId: string, uid: string) =>
          testApp
            .get(testApp.resolveOrpcPath(contract.iot.getDeviceFirmwareHistory, { deviceId }))
            .withAuth(uid)
            .query(RANGE),
      },
      {
        name: "delete it",
        row: "delete",
        stub: () =>
          vi
            .spyOn(testApp.module.get(DeleteIotDeviceUseCase), "execute")
            .mockResolvedValue(stopped),
        request: (deviceId: string, uid: string) =>
          testApp
            .delete(testApp.resolveOrpcPath(contract.iot.deleteIotDevice, { deviceId }))
            .withAuth(uid),
      },
      {
        name: "issue its certificate",
        row: "manageCredentials",
        stub: () =>
          vi
            .spyOn(testApp.module.get(IssueIotCredentialsUseCase), "execute")
            .mockResolvedValue(stopped),
        request: (deviceId: string, uid: string) =>
          testApp
            .post(testApp.resolveOrpcPath(contract.iot.issueIotCredentials, { deviceId }))
            .withAuth(uid)
            .send({}),
      },
      {
        name: "rotate its certificate",
        row: "manageCredentials",
        stub: () =>
          vi
            .spyOn(testApp.module.get(RotateIotCredentialsUseCase), "execute")
            .mockResolvedValue(stopped),
        request: (deviceId: string, uid: string) =>
          testApp
            .post(testApp.resolveOrpcPath(contract.iot.rotateIotCredentials, { deviceId }))
            .withAuth(uid)
            .send({}),
      },
      {
        name: "revoke its certificate",
        row: "manageCredentials",
        stub: () =>
          vi
            .spyOn(testApp.module.get(RevokeIotCredentialsUseCase), "execute")
            .mockResolvedValue(stopped),
        request: (deviceId: string, uid: string) =>
          testApp
            .delete(testApp.resolveOrpcPath(contract.iot.revokeIotCredentials, { deviceId }))
            .withAuth(uid),
      },
      {
        name: "rename it",
        row: "rename",
        stub: () =>
          vi
            .spyOn(testApp.module.get(UpdateIotDeviceUseCase), "execute")
            .mockResolvedValue(stopped),
        request: (deviceId: string, uid: string) =>
          testApp
            .patch(testApp.resolveOrpcPath(contract.iot.updateIotDevice, { deviceId }))
            .withAuth(uid)
            .send({ name: "Renamed" }),
      },
      {
        name: "retire it",
        row: "retire",
        stub: () =>
          vi
            .spyOn(testApp.module.get(RetireIotDeviceUseCase), "execute")
            .mockResolvedValue(stopped),
        request: (deviceId: string, uid: string) =>
          testApp
            .post(testApp.resolveOrpcPath(contract.iot.retireIotDevice, { deviceId }))
            .withAuth(uid),
      },
      {
        name: "reinstate it",
        row: "reinstate",
        stub: () =>
          vi
            .spyOn(testApp.module.get(ReinstateIotDeviceUseCase), "execute")
            .mockResolvedValue(stopped),
        request: (deviceId: string, uid: string) =>
          testApp
            .post(testApp.resolveOrpcPath(contract.iot.reinstateIotDevice, { deviceId }))
            .withAuth(uid),
      },
      {
        name: "mark it as a bench reference",
        row: "markBenchReference",
        stub: () =>
          vi
            .spyOn(testApp.module.get(SetIotDeviceBenchReferenceUseCase), "execute")
            .mockResolvedValue(stopped),
        request: (deviceId: string, uid: string) =>
          testApp
            .post(testApp.resolveOrpcPath(contract.iot.markIotDeviceBenchReference, { deviceId }))
            .withAuth(uid),
      },
      {
        name: "remove its bench reference mark",
        row: "markBenchReference",
        stub: () =>
          vi
            .spyOn(testApp.module.get(SetIotDeviceBenchReferenceUseCase), "execute")
            .mockResolvedValue(stopped),
        request: (deviceId: string, uid: string) =>
          testApp
            .delete(
              testApp.resolveOrpcPath(contract.iot.unmarkIotDeviceBenchReference, { deviceId }),
            )
            .withAuth(uid),
      },
    ] satisfies {
      name: string;
      row: DeviceAction;
      stub: () => unknown;
      request: (deviceId: string, uid: string) => unknown;
    }[];

    function isReadRow({ row }: { row: DeviceAction }) {
      return DEVICE_ACTION_ACCESS[row].access === "read";
    }

    async function deviceGrantedTo(role: "viewer" | "admin") {
      const device = await testApp.createIotDevice({ createdBy: userId });
      const grantee = await testApp.createTestUser({});
      await testApp.addResourceGrant({
        resourceType: "device",
        resourceId: device.id,
        granteeType: "user",
        granteeId: grantee,
        role,
      });

      return { deviceId: device.id, grantee };
    }

    it.each(routes.filter(isReadRow))(
      "lets a Can view grantee $name",
      async ({ stub, request }) => {
        const execute = stub();
        const { deviceId, grantee } = await deviceGrantedTo("viewer");

        await request(deviceId, grantee).expect(StatusCodes.BAD_REQUEST);

        expect(execute).toHaveBeenCalledOnce();
      },
    );

    it.each(routes.filter((route) => !isReadRow(route)))(
      "refuses a Can view grantee who would $name (403)",
      async ({ stub, request }) => {
        const execute = stub();
        const { deviceId, grantee } = await deviceGrantedTo("viewer");

        await request(deviceId, grantee).expect(StatusCodes.FORBIDDEN);

        expect(execute).not.toHaveBeenCalled();
      },
    );

    it.each(routes)("lets a Can edit grantee $name", async ({ stub, request }) => {
      const execute = stub();
      const { deviceId, grantee } = await deviceGrantedTo("admin");

      await request(deviceId, grantee).expect(StatusCodes.BAD_REQUEST);

      expect(execute).toHaveBeenCalledOnce();
    });
  });

  describe("authorization", () => {
    // Each guarded route must delegate to AuthorizationService.can() with the
    // resource/action from its @CanAccess decorator and turn a denial into 403.
    // Mocking can() to deny pins that wiring, so a missing or wrong-action
    // decorator fails here.
    it.each([
      {
        name: "get device",
        action: "read",
        request: (deviceId: string, uid: string) =>
          testApp
            .get(testApp.resolveOrpcPath(contract.iot.getIotDevice, { deviceId }))
            .withAuth(uid),
      },
      {
        name: "rename device",
        action: "manage",
        request: (deviceId: string, uid: string) =>
          testApp
            .patch(testApp.resolveOrpcPath(contract.iot.updateIotDevice, { deviceId }))
            .withAuth(uid)
            .send({ name: "Renamed" }),
      },
      {
        name: "delete device",
        action: "manage",
        request: (deviceId: string, uid: string) =>
          testApp
            .delete(testApp.resolveOrpcPath(contract.iot.deleteIotDevice, { deviceId }))
            .withAuth(uid),
      },
      {
        name: "issue credentials",
        action: "manage",
        request: (deviceId: string, uid: string) =>
          testApp
            .post(testApp.resolveOrpcPath(contract.iot.issueIotCredentials, { deviceId }))
            .withAuth(uid)
            .send({}),
      },
      {
        name: "rotate credentials",
        action: "manage",
        request: (deviceId: string, uid: string) =>
          testApp
            .post(testApp.resolveOrpcPath(contract.iot.rotateIotCredentials, { deviceId }))
            .withAuth(uid)
            .send({}),
      },
      {
        name: "revoke credentials",
        action: "manage",
        request: (deviceId: string, uid: string) =>
          testApp
            .delete(testApp.resolveOrpcPath(contract.iot.revokeIotCredentials, { deviceId }))
            .withAuth(uid),
      },
    ])("requires $action access to $name", async ({ action, request }) => {
      const canSpy = vi
        .spyOn(testApp.module.get(AuthorizationService), "can")
        .mockResolvedValue({ allow: false, reason: "forbidden", organizationId: null });
      const deviceId = faker.string.uuid();

      await request(deviceId, userId).expect(StatusCodes.FORBIDDEN);

      expect(canSpy).toHaveBeenCalledWith(userId, {
        resourceType: "device",
        resourceId: deviceId,
        action,
      });
    });

    it("returns 403 when registering a device in an organization the caller is not a member of", async () => {
      const organizationId = faker.string.uuid();
      const isOrgMemberSpy = vi
        .spyOn(testApp.module.get(AuthorizationService), "isOrgMember")
        .mockResolvedValue(false);

      await testApp
        .post(testApp.resolveOrpcPath(contract.iot.registerIotDevice))
        .withAuth(userId)
        .send({ ...registerBody, organizationId })
        .expect(StatusCodes.FORBIDDEN);

      expect(isOrgMemberSpy).toHaveBeenCalledWith(userId, organizationId);
    });
  });
});
