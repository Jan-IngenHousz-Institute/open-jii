import { faker } from "@faker-js/faker";
import { StatusCodes } from "http-status-codes";

import { FEATURE_FLAGS } from "@repo/analytics";
import { contract } from "@repo/api/contract";
import type {
  IotDeviceGroup,
  IotDeviceGroupDetail,
  IotDeviceGroupLatestAction,
  IotDeviceGroupListItem,
  IotDeviceGroupMember,
  IotDeviceGroupMonitoring,
} from "@repo/api/domains/iot/device-group/iot-device-group.schema";
import { deviceActions } from "@repo/database";

import { AnalyticsAdapter } from "../../common/modules/analytics/analytics.adapter";
import { AwsAdapter } from "../../common/modules/aws/aws.adapter";
import { DatabricksAdapter } from "../../common/modules/databricks/databricks.adapter";
import { AppError, failure, success } from "../../common/utils/fp-utils";
import type { MockAnalyticsAdapter } from "../../test/mocks/adapters/analytics.adapter.mock";
import { TestHarness } from "../../test/test-harness";
import type { SuperTestResponse } from "../../test/test-harness";
import { DeviceDataSourceService } from "../application/services/device-data-source.service";
import { GetIotDeviceGroupMonitoringUseCase } from "../application/use-cases/get-iot-device-group-monitoring/get-iot-device-group-monitoring";
import { IssueIotDeviceGroupCredentialsUseCase } from "../application/use-cases/issue-iot-device-group-credentials/issue-iot-device-group-credentials";
import { ListIotDeviceGroupLatestActionsUseCase } from "../application/use-cases/list-iot-device-group-latest-actions/list-iot-device-group-latest-actions";
import { OnboardIotDeviceGroupUseCase } from "../application/use-cases/onboard-iot-device-group/onboard-iot-device-group";
import { RevokeIotDeviceGroupCredentialsUseCase } from "../application/use-cases/revoke-iot-device-group-credentials/revoke-iot-device-group-credentials";
import { RotateIotDeviceGroupCredentialsUseCase } from "../application/use-cases/rotate-iot-device-group-credentials/rotate-iot-device-group-credentials";
import { IOT_SERVING_STORE_PORT } from "../core/ports/serving-store.port";
import type { ServingStorePort } from "../core/ports/serving-store.port";

const MONITORING_RANGE = {
  from: "2026-08-17T00:00:00.000Z",
  to: "2026-08-18T00:00:00.000Z",
  bucket: "hour",
};

describe("IotDeviceGroupController", () => {
  const testApp = TestHarness.App;
  let userId: string;

  beforeAll(async () => {
    await testApp.setup({ mock: { AnalyticsAdapter: true } });
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    userId = await testApp.createTestUser({ name: "Owner" });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    testApp.afterEach();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  async function createGroup(name = "Field campaign"): Promise<IotDeviceGroup> {
    const response: SuperTestResponse<IotDeviceGroup> = await testApp
      .post(testApp.resolveOrpcPath(contract.iot.createIotDeviceGroup))
      .withAuth(userId)
      .send({ name })
      .expect(StatusCodes.CREATED);
    return response.body;
  }

  describe("createIotDeviceGroup", () => {
    it("creates a private group owned by the caller (201)", async () => {
      const group = await createGroup("Greenhouse A");

      expect(group.name).toBe("Greenhouse A");
      expect(group.visibility).toBe("private");
      expect(group.createdBy).toBe(userId);
      expect(group.organizationId).not.toBeNull();
    });

    it("returns 401 when unauthenticated", async () => {
      await testApp
        .post(testApp.resolveOrpcPath(contract.iot.createIotDeviceGroup))
        .withoutAuth()
        .send({ name: "x" })
        .expect(StatusCodes.UNAUTHORIZED);
    });
  });

  describe("listIotDeviceGroups", () => {
    it("lists the caller's groups with member counts", async () => {
      const group = await createGroup();
      const device = await testApp.createIotDevice({ createdBy: userId });
      await testApp
        .post(
          testApp.resolveOrpcPath(contract.iot.addIotDeviceGroupMembers, {
            groupId: group.id,
          }),
        )
        .withAuth(userId)
        .send({ deviceIds: [device.id] })
        .expect(StatusCodes.OK);

      const response: SuperTestResponse<IotDeviceGroupListItem[]> = await testApp
        .get(testApp.resolveOrpcPath(contract.iot.listIotDeviceGroups))
        .withAuth(userId)
        .expect(StatusCodes.OK);

      expect(response.body).toHaveLength(1);
      expect(response.body[0].memberCount).toBe(1);
    });

    it("does not list another user's group", async () => {
      await createGroup();
      const otherId = await testApp.createTestUser({ name: "Other" });

      const response: SuperTestResponse<IotDeviceGroupListItem[]> = await testApp
        .get(testApp.resolveOrpcPath(contract.iot.listIotDeviceGroups))
        .withAuth(otherId)
        .expect(StatusCodes.OK);

      expect(response.body).toHaveLength(0);
    });
  });

  describe("getIotDeviceGroup", () => {
    it("returns the group with the caller's capabilities (200)", async () => {
      const group = await createGroup();

      const response: SuperTestResponse<IotDeviceGroupDetail> = await testApp
        .get(testApp.resolveOrpcPath(contract.iot.getIotDeviceGroup, { groupId: group.id }))
        .withAuth(userId)
        .expect(StatusCodes.OK);

      expect(response.body.id).toBe(group.id);
      expect(response.body.capabilities.canManage).toBe(true);
    });

    it("returns 403 for another user's private group", async () => {
      const group = await createGroup();
      const otherId = await testApp.createTestUser({ name: "Other" });

      await testApp
        .get(testApp.resolveOrpcPath(contract.iot.getIotDeviceGroup, { groupId: group.id }))
        .withAuth(otherId)
        .expect(StatusCodes.FORBIDDEN);
    });
  });

  describe("updateIotDeviceGroup", () => {
    it("returns 404 for a nonexistent group", async () => {
      await testApp
        .patch(
          testApp.resolveOrpcPath(contract.iot.updateIotDeviceGroup, {
            groupId: faker.string.uuid(),
          }),
        )
        .withAuth(userId)
        .send({ name: "renamed" })
        .expect(StatusCodes.NOT_FOUND);
    });

    it("returns 403 when a non-collaborator renames the group", async () => {
      const group = await createGroup();
      const stranger = await testApp.createTestUser({ name: "Stranger" });

      await testApp
        .patch(testApp.resolveOrpcPath(contract.iot.updateIotDeviceGroup, { groupId: group.id }))
        .withAuth(stranger)
        .send({ name: "renamed" })
        .expect(StatusCodes.FORBIDDEN);
    });

    it("renames the group (200)", async () => {
      const group = await createGroup();

      const response: SuperTestResponse<IotDeviceGroup> = await testApp
        .patch(testApp.resolveOrpcPath(contract.iot.updateIotDeviceGroup, { groupId: group.id }))
        .withAuth(userId)
        .send({ name: "Renamed" })
        .expect(StatusCodes.OK);

      expect(response.body.name).toBe("Renamed");
    });
  });

  describe("deleteIotDeviceGroup", () => {
    it("returns 404 when deleting a nonexistent group", async () => {
      await testApp
        .delete(
          testApp.resolveOrpcPath(contract.iot.deleteIotDeviceGroup, {
            groupId: faker.string.uuid(),
          }),
        )
        .withAuth(userId)
        .expect(StatusCodes.NOT_FOUND);
    });

    it("deletes the group (204)", async () => {
      const group = await createGroup();

      await testApp
        .delete(testApp.resolveOrpcPath(contract.iot.deleteIotDeviceGroup, { groupId: group.id }))
        .withAuth(userId)
        .expect(StatusCodes.NO_CONTENT);

      // Gone means gone: the guard resolves a deleted group to 404, not 403.
      await testApp
        .get(testApp.resolveOrpcPath(contract.iot.getIotDeviceGroup, { groupId: group.id }))
        .withAuth(userId)
        .expect(StatusCodes.NOT_FOUND);
    });
  });

  describe("onboardIotDeviceGroup", () => {
    it("returns a per-device outcome list (200)", async () => {
      const group = await createGroup();
      const device = await testApp.createIotDevice({ createdBy: userId, status: "active" });
      await testApp
        .post(
          testApp.resolveOrpcPath(contract.iot.addIotDeviceGroupMembers, {
            groupId: group.id,
          }),
        )
        .withAuth(userId)
        .send({ deviceIds: [device.id] })
        .expect(StatusCodes.OK);
      const awsAdapter = testApp.module.get(AwsAdapter);
      vi.spyOn(awsAdapter, "getIotDataEndpoint").mockResolvedValue(
        success("data.iot.example.amazonaws.com"),
      );

      const response: SuperTestResponse<{
        devices: { deviceId: string; config: { thingName: string } | null; error: string | null }[];
      }> = await testApp
        .post(
          testApp.resolveOrpcPath(contract.iot.onboardIotDeviceGroup, {
            groupId: group.id,
          }),
        )
        .withAuth(userId)
        .send({ experimentIds: [] })
        .expect(StatusCodes.OK);

      expect(response.body.devices).toHaveLength(1);
      expect(response.body.devices[0].deviceId).toBe(device.id);
      expect(response.body.devices[0].config?.thingName).toBe(device.thingName);
    });

    it("returns 403 for a viewer without contribute access", async () => {
      const group = await createGroup();
      const stranger = await testApp.createTestUser({ name: "Stranger" });

      await testApp
        .post(
          testApp.resolveOrpcPath(contract.iot.onboardIotDeviceGroup, {
            groupId: group.id,
          }),
        )
        .withAuth(stranger)
        .send({ experimentIds: [] })
        .expect(StatusCodes.FORBIDDEN);
    });

    it("maps a use-case failure through the error contract (500)", async () => {
      const group = await createGroup();
      const useCase = testApp.module.get(OnboardIotDeviceGroupUseCase);
      vi.spyOn(useCase, "execute").mockResolvedValue(failure(AppError.internal("boom")));

      await testApp
        .post(
          testApp.resolveOrpcPath(contract.iot.onboardIotDeviceGroup, {
            groupId: group.id,
          }),
        )
        .withAuth(userId)
        .send({ experimentIds: [] })
        .expect(StatusCodes.INTERNAL_SERVER_ERROR);
    });
  });

  describe("group credentials", () => {
    const CERT = {
      certificateId: "cert-new",
      certificateArn: "arn:aws:iot:eu-central-1:000000000000:cert/cert-new",
      certificatePem: "PEM",
      publicKey: "PUB",
      privateKey: "KEY",
    };

    async function addMember(groupId: string, deviceId: string) {
      await testApp
        .post(testApp.resolveOrpcPath(contract.iot.addIotDeviceGroupMembers, { groupId }))
        .withAuth(userId)
        .send({ deviceIds: [deviceId] })
        .expect(StatusCodes.OK);
    }

    it("issues per-device credentials for the selection (200)", async () => {
      const group = await createGroup();
      const device = await testApp.createIotDevice({ createdBy: userId, status: "registered" });
      await addMember(group.id, device.id);
      const awsAdapter = testApp.module.get(AwsAdapter);
      vi.spyOn(awsAdapter, "createDeviceCertificate").mockResolvedValue(success(CERT));
      vi.spyOn(awsAdapter, "attachThingPrincipal").mockResolvedValue(success(undefined));
      vi.spyOn(awsAdapter, "attachDevicePolicies").mockResolvedValue(success(undefined));

      const response: SuperTestResponse<{
        devices: {
          deviceId: string;
          thingName: string | null;
          credentials: { privateKey: string } | null;
          error: string | null;
        }[];
      }> = await testApp
        .post(
          testApp.resolveOrpcPath(contract.iot.issueIotDeviceGroupCredentials, {
            groupId: group.id,
          }),
        )
        .withAuth(userId)
        .send({ deviceIds: [device.id] })
        .expect(StatusCodes.OK);

      expect(response.body.devices).toEqual([
        {
          deviceId: device.id,
          thingName: device.thingName,
          credentials: CERT,
          error: null,
          reason: null,
        },
      ]);
    });

    describe("in production", () => {
      beforeEach(() => {
        vi.stubEnv("NODE_ENV", "production");
      });

      afterEach(() => {
        vi.unstubAllEnvs();
      });

      it("lists a MiniPAR with FAMILY_NEVER_CONNECTS and its values (200)", async () => {
        const group = await createGroup();
        const sensor = await testApp.createIotDevice({
          createdBy: userId,
          deviceType: "minipar",
          thingArn: null,
        });
        await addMember(group.id, sensor.id);

        const response: SuperTestResponse<{
          devices: { deviceId: string; reason: unknown }[];
        }> = await testApp
          .post(
            testApp.resolveOrpcPath(contract.iot.issueIotDeviceGroupCredentials, {
              groupId: group.id,
            }),
          )
          .withAuth(userId)
          .send({ deviceIds: [sensor.id] })
          .expect(StatusCodes.OK);

        expect(response.body.devices[0].reason).toEqual({
          code: "FAMILY_NEVER_CONNECTS",
          details: { productName: "MiniPAR" },
        });
      });
    });

    it("revokes the selection with per-device outcomes (200)", async () => {
      const group = await createGroup();
      const device = await testApp.createIotDevice({
        createdBy: userId,
        status: "active",
        certificateId: "cert-old",
        certificateArn: "arn:aws:iot:eu-central-1:000000000000:cert/cert-old",
      });
      await addMember(group.id, device.id);
      const awsAdapter = testApp.module.get(AwsAdapter);
      vi.spyOn(awsAdapter, "setCertificateStatus").mockResolvedValue(success(undefined));
      vi.spyOn(awsAdapter, "detachThingPrincipal").mockResolvedValue(success(undefined));

      const response: SuperTestResponse<{
        devices: { deviceId: string; error: string | null }[];
      }> = await testApp
        .post(
          testApp.resolveOrpcPath(contract.iot.revokeIotDeviceGroupCredentials, {
            groupId: group.id,
          }),
        )
        .withAuth(userId)
        .send({})
        .expect(StatusCodes.OK);

      expect(response.body.devices).toEqual([{ deviceId: device.id, error: null }]);
    });

    it("returns 403 for a caller without manage access on the group", async () => {
      const group = await createGroup();
      const stranger = await testApp.createTestUser({ name: "Stranger" });

      await testApp
        .post(
          testApp.resolveOrpcPath(contract.iot.issueIotDeviceGroupCredentials, {
            groupId: group.id,
          }),
        )
        .withAuth(stranger)
        .send({})
        .expect(StatusCodes.FORBIDDEN);
      await testApp
        .post(
          testApp.resolveOrpcPath(contract.iot.rotateIotDeviceGroupCredentials, {
            groupId: group.id,
          }),
        )
        .withAuth(stranger)
        .send({})
        .expect(StatusCodes.FORBIDDEN);
      await testApp
        .post(
          testApp.resolveOrpcPath(contract.iot.revokeIotDeviceGroupCredentials, {
            groupId: group.id,
          }),
        )
        .withAuth(stranger)
        .send({})
        .expect(StatusCodes.FORBIDDEN);
    });

    it("maps use-case failures through the error contract (500)", async () => {
      const group = await createGroup();
      const boom = failure(AppError.internal("boom"));
      vi.spyOn(
        testApp.module.get(IssueIotDeviceGroupCredentialsUseCase),
        "execute",
      ).mockResolvedValue(boom);
      vi.spyOn(
        testApp.module.get(RotateIotDeviceGroupCredentialsUseCase),
        "execute",
      ).mockResolvedValue(boom);
      vi.spyOn(
        testApp.module.get(RevokeIotDeviceGroupCredentialsUseCase),
        "execute",
      ).mockResolvedValue(boom);

      await testApp
        .post(
          testApp.resolveOrpcPath(contract.iot.issueIotDeviceGroupCredentials, {
            groupId: group.id,
          }),
        )
        .withAuth(userId)
        .send({})
        .expect(StatusCodes.INTERNAL_SERVER_ERROR);
      await testApp
        .post(
          testApp.resolveOrpcPath(contract.iot.rotateIotDeviceGroupCredentials, {
            groupId: group.id,
          }),
        )
        .withAuth(userId)
        .send({})
        .expect(StatusCodes.INTERNAL_SERVER_ERROR);
      await testApp
        .post(
          testApp.resolveOrpcPath(contract.iot.revokeIotDeviceGroupCredentials, {
            groupId: group.id,
          }),
        )
        .withAuth(userId)
        .send({})
        .expect(StatusCodes.INTERNAL_SERVER_ERROR);
    });
  });

  describe("getIotDeviceGroupMonitoring", () => {
    it("returns per-member health facts (200)", async () => {
      const group = await createGroup();
      const device = await testApp.createIotDevice({ createdBy: userId, name: "Gateway" });
      await testApp
        .post(
          testApp.resolveOrpcPath(contract.iot.addIotDeviceGroupMembers, {
            groupId: group.id,
          }),
        )
        .withAuth(userId)
        .send({ deviceIds: [device.id] })
        .expect(StatusCodes.OK);
      const awsAdapter = testApp.module.get(AwsAdapter);
      const databricksAdapter = testApp.module.get(DatabricksAdapter);
      vi.spyOn(awsAdapter, "searchThingsConnectivity").mockResolvedValue(
        success(
          new Map([
            [device.thingName, { thingName: device.thingName, connected: true, lastSeenAt: null }],
          ]),
        ),
      );
      vi.spyOn(databricksAdapter, "getDevicesLastActivity").mockResolvedValue(
        success(new Map([[device.thingName, "2026-08-18T10:00:00.000Z"]])),
      );
      vi.spyOn(databricksAdapter, "getDevicesThroughput").mockResolvedValue(
        success([
          { bucketStart: "2026-08-17T10:00:00.000Z", clientId: device.thingName, count: 3 },
        ]),
      );
      vi.spyOn(databricksAdapter, "getDevicesLifecycleEvents").mockResolvedValue(success([]));
      vi.spyOn(databricksAdapter, "getDevicesDataByExperiment").mockResolvedValue(success([]));
      vi.spyOn(databricksAdapter, "getDevicesFirmware").mockResolvedValue(success([]));

      const response: SuperTestResponse<{
        members: { deviceId: string; connectivity: { connected: boolean } | null }[];
        throughput: { deviceId: string | null; count: number }[];
        pipelineUnavailable: boolean;
      }> = await testApp
        .get(
          testApp.resolveOrpcPath(contract.iot.getIotDeviceGroupMonitoring, {
            groupId: group.id,
          }),
        )
        .withAuth(userId)
        .query(MONITORING_RANGE)
        .expect(StatusCodes.OK);

      expect(response.body.pipelineUnavailable).toBe(false);
      expect(response.body.members).toHaveLength(1);
      expect(response.body.members[0].deviceId).toBe(device.id);
      expect(response.body.members[0].connectivity?.connected).toBe(true);
      expect(response.body.throughput).toEqual([
        { bucketStart: "2026-08-17T10:00:00.000Z", deviceId: device.id, count: 3 },
      ]);
    });

    it("pages the roster and shares telemetry across views of the same window", async () => {
      const group = await createGroup();
      const devices = await Promise.all(
        Array.from({ length: 21 }, (_, index) =>
          testApp.createIotDevice({
            createdBy: userId,
            name: `Gateway ${String(index).padStart(2, "0")}`,
            deviceType: "ambyte",
          }),
        ),
      );
      await testApp
        .post(testApp.resolveOrpcPath(contract.iot.addIotDeviceGroupMembers, { groupId: group.id }))
        .withAuth(userId)
        .send({ deviceIds: devices.map(({ id }) => id) })
        .expect(StatusCodes.OK);

      const awsAdapter = testApp.module.get(AwsAdapter);
      const databricksAdapter = testApp.module.get(DatabricksAdapter);
      const telemetry = [
        vi.spyOn(awsAdapter, "searchThingsConnectivity").mockResolvedValue(success(new Map())),
        vi.spyOn(databricksAdapter, "getDevicesLastActivity").mockResolvedValue(success(new Map())),
        vi
          .spyOn(databricksAdapter, "getDevicesThroughput")
          .mockResolvedValue(
            success([
              { bucketStart: "2026-08-17T10:00:00.000Z", clientId: devices[0].thingName, count: 7 },
            ]),
          ),
        vi.spyOn(databricksAdapter, "getDevicesLifecycleEvents").mockResolvedValue(success([])),
        vi.spyOn(databricksAdapter, "getDevicesDataByExperiment").mockResolvedValue(success([])),
        vi.spyOn(databricksAdapter, "getDevicesFirmware").mockResolvedValue(success([])),
      ];

      const path = testApp.resolveOrpcPath(contract.iot.getIotDeviceGroupMonitoring, {
        groupId: group.id,
      });
      const query = {
        ...MONITORING_RANGE,
        "sort[0][field]": "name",
        "sort[0][direction]": "asc",
        health: "unknown",
      };
      const first: SuperTestResponse<IotDeviceGroupMonitoring> = await testApp
        .get(path)
        .withAuth(userId)
        .query({ ...query, page: 1 })
        .expect(StatusCodes.OK);
      const second: SuperTestResponse<IotDeviceGroupMonitoring> = await testApp
        .get(path)
        .withAuth(userId)
        .query({ ...query, page: 2 })
        .expect(StatusCodes.OK);
      const filtered: SuperTestResponse<IotDeviceGroupMonitoring> = await testApp
        .get(path)
        .withAuth(userId)
        .query({ ...query, page: 1, search: "Gateway 20" })
        .expect(StatusCodes.OK);

      expect(first.body.members).toHaveLength(20);
      expect(second.body.members.map(({ name }) => name)).toEqual(["Gateway 20"]);
      expect(second.body.pagination).toMatchObject({
        page: 2,
        pageSize: 20,
        totalPages: 2,
        groupSize: 21,
        totalCount: 21,
        unknown: 21,
        labels: { [devices[0].id]: "Gateway 00" },
      });
      expect(second.body.throughput).toEqual(first.body.throughput);
      expect(second.body.throughput).toHaveLength(1);
      expect(filtered.body.throughput).toEqual([]);
      expect(filtered.body.pagination).toMatchObject({ groupSize: 21, totalCount: 1, unknown: 1 });
      for (const read of telemetry) expect(read).toHaveBeenCalledTimes(1);

      await testApp
        .get(path)
        .withAuth(userId)
        .query({ ...query, page: 1, bucket: "day" })
        .expect(StatusCodes.OK);
      for (const read of telemetry) expect(read).toHaveBeenCalledTimes(2);

      await testApp
        .delete(
          testApp.resolveOrpcPath(contract.iot.removeIotDeviceGroupMember, {
            groupId: group.id,
            deviceId: devices[20].id,
          }),
        )
        .withAuth(userId)
        .expect(StatusCodes.NO_CONTENT);
      const afterRemoval: SuperTestResponse<IotDeviceGroupMonitoring> = await testApp
        .get(path)
        .withAuth(userId)
        .query({ ...query, page: 2 })
        .expect(StatusCodes.OK);
      expect(afterRemoval.body.members).toEqual([]);
      expect(afterRemoval.body.pagination).toMatchObject({ groupSize: 20, totalPages: 1 });
      for (const read of telemetry) expect(read).toHaveBeenCalledTimes(3);
    });

    it("accepts a window of exactly 31 days (200)", async () => {
      const group = await createGroup();

      await testApp
        .get(
          testApp.resolveOrpcPath(contract.iot.getIotDeviceGroupMonitoring, {
            groupId: group.id,
          }),
        )
        .withAuth(userId)
        .query({ from: "2026-01-01T00:00:00.000Z", to: "2026-02-01T00:00:00.000Z", bucket: "day" })
        .expect(StatusCodes.OK);
    });

    it("maps a use-case failure through the error contract (500)", async () => {
      const group = await createGroup();
      const useCase = testApp.module.get(GetIotDeviceGroupMonitoringUseCase);
      vi.spyOn(useCase, "execute").mockResolvedValue(failure(AppError.internal("boom")));

      await testApp
        .get(
          testApp.resolveOrpcPath(contract.iot.getIotDeviceGroupMonitoring, {
            groupId: group.id,
          }),
        )
        .withAuth(userId)
        .query(MONITORING_RANGE)
        .expect(StatusCodes.INTERNAL_SERVER_ERROR);
    });

    it("reads the group's facts from the store once the session user's store flag is on", async () => {
      const group = await createGroup();
      const device = await testApp.createIotDevice({ createdBy: userId, name: "Gateway" });
      await testApp
        .post(testApp.resolveOrpcPath(contract.iot.addIotDeviceGroupMembers, { groupId: group.id }))
        .withAuth(userId)
        .send({ deviceIds: [device.id] })
        .expect(StatusCodes.OK);
      const analyticsAdapter: MockAnalyticsAdapter = testApp.module.get(AnalyticsAdapter);
      analyticsAdapter.setFlag(FEATURE_FLAGS.STORE_EXPERIMENT_READS, true);
      const servingStore: ServingStorePort = testApp.module.get(IOT_SERVING_STORE_PORT);
      vi.spyOn(servingStore, "isConfigured").mockReturnValue(true);
      vi.spyOn(servingStore, "hasDeviceEventsLoaded").mockResolvedValue(success(true));
      const sourceFor = vi.spyOn(testApp.module.get(DeviceDataSourceService), "sourceFor");
      vi.spyOn(testApp.module.get(AwsAdapter), "searchThingsConnectivity").mockResolvedValue(
        success(new Map()),
      );
      const store = vi
        .spyOn(servingStore, "getDevicesThroughput")
        .mockResolvedValue(
          success([
            { bucketStart: "2026-08-17T10:00:00.000Z", clientId: device.thingName, count: 4 },
          ]),
        );
      vi.spyOn(servingStore, "getDevicesLastActivity").mockResolvedValue(success(new Map()));
      vi.spyOn(servingStore, "getDevicesLifecycleEvents").mockResolvedValue(success([]));
      vi.spyOn(servingStore, "getDevicesDataByExperiment").mockResolvedValue(success([]));
      vi.spyOn(servingStore, "getDevicesFirmware").mockResolvedValue(success([]));
      const warehouse = vi.spyOn(testApp.module.get(DatabricksAdapter), "getDevicesThroughput");

      const response: SuperTestResponse<IotDeviceGroupMonitoring> = await testApp
        .get(
          testApp.resolveOrpcPath(contract.iot.getIotDeviceGroupMonitoring, {
            groupId: group.id,
          }),
        )
        .withAuth(userId)
        .query(MONITORING_RANGE)
        .expect(StatusCodes.OK);

      expect(response.body.throughput).toEqual([
        { bucketStart: "2026-08-17T10:00:00.000Z", deviceId: device.id, count: 4 },
      ]);
      expect(sourceFor).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: userId }));
      expect(store).toHaveBeenCalledOnce();
      expect(warehouse).not.toHaveBeenCalled();
    });

    it("rejects a window wider than 31 days (400)", async () => {
      const group = await createGroup();

      await testApp
        .get(
          testApp.resolveOrpcPath(contract.iot.getIotDeviceGroupMonitoring, {
            groupId: group.id,
          }),
        )
        .withAuth(userId)
        .query({ from: "2026-01-01T00:00:00.000Z", to: "2026-03-01T00:00:00.000Z", bucket: "day" })
        .expect(StatusCodes.BAD_REQUEST);
    });

    it("returns 403 for another user's private group", async () => {
      const group = await createGroup();
      const stranger = await testApp.createTestUser({ name: "Stranger" });

      await testApp
        .get(
          testApp.resolveOrpcPath(contract.iot.getIotDeviceGroupMonitoring, {
            groupId: group.id,
          }),
        )
        .withAuth(stranger)
        .query(MONITORING_RANGE)
        .expect(StatusCodes.FORBIDDEN);
    });
  });

  describe("listIotDeviceGroupLatestActions", () => {
    async function flashedMember(groupId: string, organizationId?: string) {
      const device = await testApp.createIotDevice({ createdBy: userId, organizationId });
      await testApp
        .post(testApp.resolveOrpcPath(contract.iot.addIotDeviceGroupMembers, { groupId }))
        .withAuth(userId)
        .send({ deviceIds: [device.id] })
        .expect(StatusCodes.OK);
      await testApp.database.insert(deviceActions).values({
        deviceId: device.id,
        kind: "flash",
        channel: "bench",
        performedBy: userId,
        written: { tag: "v1.4.0", version: "1.4.0" },
        startedAt: new Date("2026-12-03T10:00:00.000Z"),
      });
      return device.id;
    }

    function latestPath(groupId: string) {
      return testApp.resolveOrpcPath(contract.iot.listIotDeviceGroupLatestActions, { groupId });
    }

    async function latestDeviceIds(groupId: string, asUserId: string) {
      const response: SuperTestResponse<IotDeviceGroupLatestAction[]> = await testApp
        .get(latestPath(groupId))
        .withAuth(asUserId)
        .expect(StatusCodes.OK);
      return response.body.map((action) => action.deviceId).sort();
    }

    it("returns the latest action of each member, with only what a row shows (200)", async () => {
      const group = await createGroup();
      const deviceId = await flashedMember(group.id);

      const response: SuperTestResponse<IotDeviceGroupLatestAction[]> = await testApp
        .get(latestPath(group.id))
        .withAuth(userId)
        .expect(StatusCodes.OK);

      expect(response.body).toEqual([
        {
          deviceId,
          kind: "flash",
          written: { version: "1.4.0" },
          outcome: "started",
          failure: null,
          startedAt: "2026-12-03T10:00:00.000Z",
        },
      ]);
    });

    it("returns 401 when unauthenticated", async () => {
      const group = await createGroup();

      await testApp.get(latestPath(group.id)).withoutAuth().expect(StatusCodes.UNAUTHORIZED);
    });

    it("returns 403 for a stranger, who may open one of the devices all the same", async () => {
      const group = await createGroup();
      const deviceId = await flashedMember(group.id);
      const stranger = await testApp.createTestUser({ name: "Stranger" });
      await testApp.addResourceGrant({
        resourceType: "device",
        resourceId: deviceId,
        granteeType: "user",
        granteeId: stranger,
        role: "viewer",
      });

      await testApp.get(latestPath(group.id)).withAuth(stranger).expect(StatusCodes.FORBIDDEN);
    });

    it("leaves out, for a viewer of the group, every device they may not open", async () => {
      const group = await createGroup();
      const opened = await flashedMember(group.id);
      const closed = await flashedMember(group.id);
      const viewer = await testApp.createTestUser({ name: "Viewer" });
      await testApp.addResourceGrant({
        resourceType: "device_group",
        resourceId: group.id,
        granteeType: "user",
        granteeId: viewer,
        role: "viewer",
      });

      expect(await latestDeviceIds(group.id, viewer)).toEqual([]);

      await testApp.addResourceGrant({
        resourceType: "device",
        resourceId: opened,
        granteeType: "user",
        granteeId: viewer,
        role: "viewer",
      });

      expect(await latestDeviceIds(group.id, viewer)).toEqual([opened]);
      for (const [deviceId, status] of [
        [opened, StatusCodes.OK],
        [closed, StatusCodes.FORBIDDEN],
      ] as const) {
        await testApp
          .get(testApp.resolveOrpcPath(contract.iot.listDeviceActions, { deviceId }))
          .withAuth(viewer)
          .expect(status);
      }
    });

    it("shows a member of the owning organization every device the organization owns", async () => {
      const lab = await testApp.createOrganization();
      await testApp.addOrganizationMember(lab, userId, "owner");
      const colleague = await testApp.createTestUser({ name: "Colleague" });
      await testApp.addOrganizationMember(lab, colleague);
      const created: SuperTestResponse<IotDeviceGroup> = await testApp
        .post(testApp.resolveOrpcPath(contract.iot.createIotDeviceGroup))
        .withAuth(userId)
        .send({ name: "Lab bench", organizationId: lab })
        .expect(StatusCodes.CREATED);
      const groupId = created.body.id;
      const owned = [await flashedMember(groupId, lab), await flashedMember(groupId, lab)];
      await flashedMember(groupId);

      expect(await latestDeviceIds(groupId, colleague)).toEqual(owned.sort());
    });

    it("maps a use-case failure through the error contract (500)", async () => {
      const group = await createGroup();
      vi.spyOn(
        testApp.module.get(ListIotDeviceGroupLatestActionsUseCase),
        "execute",
      ).mockResolvedValue(failure(AppError.internal("boom")));

      await testApp
        .get(latestPath(group.id))
        .withAuth(userId)
        .expect(StatusCodes.INTERNAL_SERVER_ERROR);
    });
  });

  describe("membership", () => {
    it("adds devices, lists the shallow roster, and removes a member", async () => {
      const group = await createGroup();
      const device = await testApp.createIotDevice({ createdBy: userId, name: null });

      const added: SuperTestResponse<IotDeviceGroupMember[]> = await testApp
        .post(
          testApp.resolveOrpcPath(contract.iot.addIotDeviceGroupMembers, {
            groupId: group.id,
          }),
        )
        .withAuth(userId)
        .send({ deviceIds: [device.id] })
        .expect(StatusCodes.OK);

      expect(added.body).toHaveLength(1);
      expect(added.body[0]).toMatchObject({
        deviceId: device.id,
        name: null,
        serialNumber: device.serialNumber,
      });

      await testApp
        .delete(
          testApp.resolveOrpcPath(contract.iot.removeIotDeviceGroupMember, {
            groupId: group.id,
            deviceId: device.id,
          }),
        )
        .withAuth(userId)
        .expect(StatusCodes.NO_CONTENT);

      const roster: SuperTestResponse<IotDeviceGroupMember[]> = await testApp
        .get(
          testApp.resolveOrpcPath(contract.iot.listIotDeviceGroupMembers, {
            groupId: group.id,
          }),
        )
        .withAuth(userId)
        .expect(StatusCodes.OK);
      expect(roster.body).toHaveLength(0);
    });

    it("enriches the roster with fleet-index connectivity, degrading to unknown", async () => {
      const group = await createGroup();
      const device = await testApp.createIotDevice({ createdBy: userId });
      await testApp
        .post(
          testApp.resolveOrpcPath(contract.iot.addIotDeviceGroupMembers, {
            groupId: group.id,
          }),
        )
        .withAuth(userId)
        .send({ deviceIds: [device.id] })
        .expect(StatusCodes.OK);
      const rosterPath = testApp.resolveOrpcPath(contract.iot.listIotDeviceGroupMembers, {
        groupId: group.id,
      });
      const awsAdapter = testApp.module.get(AwsAdapter);
      const search = vi
        .spyOn(awsAdapter, "searchThingsConnectivity")
        .mockResolvedValue(
          success(
            new Map([
              [
                device.thingName,
                { thingName: device.thingName, connected: true, lastSeenAt: null },
              ],
            ]),
          ),
        );

      const online: SuperTestResponse<IotDeviceGroupMember[]> = await testApp
        .get(rosterPath)
        .withAuth(userId)
        .expect(StatusCodes.OK);
      expect(online.body[0].connected).toBe(true);

      // A fleet-index failure degrades every row to unknown, never an error.
      search.mockResolvedValue(failure(AppError.internal("index down")));
      const unknown: SuperTestResponse<IotDeviceGroupMember[]> = await testApp
        .get(rosterPath)
        .withAuth(userId)
        .expect(StatusCodes.OK);
      expect(unknown.body[0].connected).toBeNull();
    });

    it("re-adding a member is a no-op, not an error", async () => {
      const group = await createGroup();
      const device = await testApp.createIotDevice({ createdBy: userId });
      const path = testApp.resolveOrpcPath(contract.iot.addIotDeviceGroupMembers, {
        groupId: group.id,
      });

      await testApp
        .post(path)
        .withAuth(userId)
        .send({ deviceIds: [device.id] })
        .expect(200);
      const again: SuperTestResponse<IotDeviceGroupMember[]> = await testApp
        .post(path)
        .withAuth(userId)
        .send({ deviceIds: [device.id] })
        .expect(StatusCodes.OK);

      expect(again.body).toHaveLength(1);
    });

    it("rejects the batch when a device is not manageable by the caller", async () => {
      const group = await createGroup();
      const mine = await testApp.createIotDevice({ createdBy: userId });
      const otherId = await testApp.createTestUser({ name: "Other" });
      const theirs = await testApp.createIotDevice({ createdBy: otherId });

      await testApp
        .post(
          testApp.resolveOrpcPath(contract.iot.addIotDeviceGroupMembers, {
            groupId: group.id,
          }),
        )
        .withAuth(userId)
        .send({ deviceIds: [mine.id, theirs.id] })
        .expect(StatusCodes.FORBIDDEN);

      const roster: SuperTestResponse<IotDeviceGroupMember[]> = await testApp
        .get(
          testApp.resolveOrpcPath(contract.iot.listIotDeviceGroupMembers, {
            groupId: group.id,
          }),
        )
        .withAuth(userId)
        .expect(StatusCodes.OK);
      expect(roster.body).toHaveLength(0);
    });

    it("rejects a batch containing an unknown device (404)", async () => {
      const group = await createGroup();

      await testApp
        .post(
          testApp.resolveOrpcPath(contract.iot.addIotDeviceGroupMembers, {
            groupId: group.id,
          }),
        )
        .withAuth(userId)
        .send({ deviceIds: [faker.string.uuid()] })
        .expect(StatusCodes.NOT_FOUND);
    });
  });
});
