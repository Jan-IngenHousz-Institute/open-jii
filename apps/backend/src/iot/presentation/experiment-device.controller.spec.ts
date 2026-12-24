import { StatusCodes } from "http-status-codes";

import { FEATURE_FLAGS } from "@repo/analytics";
import { contract } from "@repo/api/contract";
import type {
  ExperimentDeviceSeries,
  ExperimentDevicesOverview,
} from "@repo/api/domains/experiment/devices/experiment-devices.schema";
import type {
  DeviceExperimentList,
  DeviceOnboardingConfig,
} from "@repo/api/domains/iot/iot.schema";
import { eq, experiments, iotDevices } from "@repo/database";

import { AnalyticsAdapter } from "../../common/modules/analytics/analytics.adapter";
import { AwsAdapter } from "../../common/modules/aws/aws.adapter";
import { DatabricksAdapter } from "../../common/modules/databricks/databricks.adapter";
import { success } from "../../common/utils/fp-utils";
import type { MockAnalyticsAdapter } from "../../test/mocks/adapters/analytics.adapter.mock";
import { TestHarness } from "../../test/test-harness";
import type { SuperTestResponse } from "../../test/test-harness";
import { DeviceDataSourceService } from "../application/services/device-data-source.service";
import { IOT_SERVING_STORE_PORT } from "../core/ports/serving-store.port";
import type { ServingStorePort } from "../core/ports/serving-store.port";

const ENDPOINT = "abc123-ats.iot.eu-central-1.amazonaws.com";

describe("ExperimentDeviceController", () => {
  const testApp = TestHarness.App;
  let userId: string;
  let databricksAdapter: DatabricksAdapter;

  beforeAll(async () => {
    await testApp.setup({ mock: { AnalyticsAdapter: true } });
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    userId = await testApp.createTestUser({ name: "Owner" });
    const awsAdapter = testApp.module.get(AwsAdapter);
    vi.spyOn(awsAdapter, "getIotDataEndpoint").mockResolvedValue(success(ENDPOINT));
    // The list is an orchestrated read; keep its enrichments quiet and offline here.
    vi.spyOn(awsAdapter, "searchThingsConnectivity").mockResolvedValue(success(new Map()));
    databricksAdapter = testApp.module.get(DatabricksAdapter);
    vi.spyOn(databricksAdapter, "getExperimentPublishers").mockResolvedValue(success([]));
    vi.spyOn(databricksAdapter, "getDevicesLastActivity").mockResolvedValue(success(new Map()));
    vi.spyOn(databricksAdapter, "getExperimentDeviceStats").mockResolvedValue(success([]));
  });

  afterEach(() => {
    vi.restoreAllMocks();
    testApp.afterEach();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  const onboardPath = (deviceId: string) =>
    testApp.resolveOrpcPath(contract.iot.onboardDevice, { deviceId });

  it("onboards a device and returns its config (200)", async () => {
    const device = await testApp.createIotDevice({ createdBy: userId, status: "active" });
    const { experiment } = await testApp.createExperiment({ name: "Photosynthesis", userId });

    const response: SuperTestResponse<DeviceOnboardingConfig> = await testApp
      .post(onboardPath(device.id))
      .withAuth(userId)
      .send({ experimentIds: [experiment.id] })
      .expect(StatusCodes.OK);

    expect(response.body.thingName).toBe(device.thingName);
    expect(response.body.endpoint).toBe(ENDPOINT);
    expect(response.body.experiments).toHaveLength(1);
    expect(response.body.experiments[0].experimentName).toBe("Photosynthesis");
    expect(response.body.experiments[0].topicPrefix).toBe(
      `experiment/data_ingest/v1/${experiment.id}/${device.deviceType}`,
    );
  });

  it("re-issues the config for an empty body (200)", async () => {
    const device = await testApp.createIotDevice({ createdBy: userId, status: "active" });
    const { experiment } = await testApp.createExperiment({ name: "E", userId });
    await testApp
      .post(onboardPath(device.id))
      .withAuth(userId)
      .send({ experimentIds: [experiment.id] })
      .expect(StatusCodes.OK);

    const response: SuperTestResponse<DeviceOnboardingConfig> = await testApp
      .post(onboardPath(device.id))
      .withAuth(userId)
      .send({})
      .expect(StatusCodes.OK);

    expect(response.body.experiments).toHaveLength(1);
  });

  it("lists the experiments a device serves (200)", async () => {
    const device = await testApp.createIotDevice({ createdBy: userId, status: "active" });
    const { experiment } = await testApp.createExperiment({ name: "Alpha", userId });
    await testApp
      .post(onboardPath(device.id))
      .withAuth(userId)
      .send({ experimentIds: [experiment.id] })
      .expect(StatusCodes.OK);

    const path = testApp.resolveOrpcPath(contract.iot.listDeviceExperiments, {
      deviceId: device.id,
    });
    const response: SuperTestResponse<DeviceExperimentList> = await testApp
      .get(path)
      .withAuth(userId)
      .expect(StatusCodes.OK);

    expect(response.body).toHaveLength(1);
    expect(response.body[0].name).toBe("Alpha");
    expect(response.body[0].organizationId).toBe(experiment.organizationId);
    expect(response.body[0].addedAt).toEqual(expect.any(String));
  });

  it("lists and detaches a device on the experiment side", async () => {
    const device = await testApp.createIotDevice({ createdBy: userId, status: "active" });
    const { experiment } = await testApp.createExperiment({ name: "E", userId });
    await testApp
      .post(onboardPath(device.id))
      .withAuth(userId)
      .send({ experimentIds: [experiment.id] })
      .expect(StatusCodes.OK);

    const listPath = testApp.resolveOrpcPath(contract.experiments.listExperimentDevices, {
      id: experiment.id,
    });
    const listed: SuperTestResponse<ExperimentDevicesOverview> = await testApp
      .get(listPath)
      .withAuth(userId)
      .expect(StatusCodes.OK);
    expect(listed.body.devices).toHaveLength(1);
    expect(listed.body.devices[0].device?.id).toBe(device.id);
    // A bound row is onboarded by definition, so the count the badge reads is at least one.
    expect(listed.body.devices[0].device?.boundExperimentCount).toBeGreaterThanOrEqual(1);

    const removePath = testApp.resolveOrpcPath(contract.experiments.removeExperimentDevice, {
      id: experiment.id,
      deviceId: device.id,
    });
    await testApp.delete(removePath).withAuth(userId).expect(StatusCodes.NO_CONTENT);

    const after: SuperTestResponse<ExperimentDevicesOverview> = await testApp
      .get(listPath)
      .withAuth(userId)
      .expect(StatusCodes.OK);
    expect(after.body.devices).toEqual([]);
  });

  it("pages matching experiment devices before connectivity lookup and counts all facet matches", async () => {
    const { experiment } = await testApp.createExperiment({ name: "Paged experiment", userId });
    const thingNames: string[] = [];
    for (let index = 0; index < 21; index += 1) {
      const device = await testApp.createIotDevice({
        createdBy: userId,
        name: `Bench ${String(index).padStart(2, "0")}`,
        deviceType: "ambyte",
        status: "active",
      });
      thingNames.push(device.thingName);
      await testApp
        .post(onboardPath(device.id))
        .withAuth(userId)
        .send({ experimentIds: [experiment.id] })
        .expect(StatusCodes.OK);
    }
    const retired = await testApp.createIotDevice({
      createdBy: userId,
      name: "Bench retired",
      deviceType: "ambyte",
      status: "active",
    });
    await testApp
      .post(onboardPath(retired.id))
      .withAuth(userId)
      .send({ experimentIds: [experiment.id] })
      .expect(StatusCodes.OK);
    await testApp.database
      .update(iotDevices)
      .set({ status: "retired" })
      .where(eq(iotDevices.id, retired.id));

    const path = testApp.resolveOrpcPath(contract.experiments.listExperimentDevices, {
      id: experiment.id,
    });
    const query = {
      search: "Bench",
      family: "ambyte",
      status: "onboarded",
      "sort[0][field]": "registered",
      "sort[0][direction]": "asc",
    };
    const first: SuperTestResponse<ExperimentDevicesOverview> = await testApp
      .get(path)
      .withAuth(userId)
      .query({ ...query, page: 1 })
      .expect(StatusCodes.OK);
    const second: SuperTestResponse<ExperimentDevicesOverview> = await testApp
      .get(path)
      .withAuth(userId)
      .query({ ...query, page: 2 })
      .expect(StatusCodes.OK);

    expect(first.body.devices).toHaveLength(20);
    expect(second.body.devices.map(({ clientId }) => clientId)).toEqual([thingNames[20]]);
    expect(second.body.pagination).toMatchObject({
      page: 2,
      pageSize: 20,
      totalPages: 2,
      totalCount: 21,
      statusCounts: { onboarded: 21, retired: 1 },
      summary: { total: 22, onboarded: 22 },
    });
    const connectivity = vi.spyOn(testApp.module.get(AwsAdapter), "searchThingsConnectivity");
    expect(connectivity).toHaveBeenLastCalledWith([thingNames[20]]);
  });

  it("detaches a device from a since-archived experiment (204)", async () => {
    const device = await testApp.createIotDevice({ createdBy: userId, status: "active" });
    const { experiment } = await testApp.createExperiment({ name: "E", userId });
    await testApp
      .post(onboardPath(device.id))
      .withAuth(userId)
      .send({ experimentIds: [experiment.id] })
      .expect(StatusCodes.OK);

    await testApp.database
      .update(experiments)
      .set({ status: "archived" })
      .where(eq(experiments.id, experiment.id));

    const removePath = testApp.resolveOrpcPath(contract.experiments.removeExperimentDevice, {
      id: experiment.id,
      deviceId: device.id,
    });
    await testApp.delete(removePath).withAuth(userId).expect(StatusCodes.NO_CONTENT);
  });

  it("returns 400 when onboarding a device without active credentials", async () => {
    const device = await testApp.createIotDevice({ createdBy: userId, status: "registered" });
    const { experiment } = await testApp.createExperiment({ name: "E", userId });

    await testApp
      .post(onboardPath(device.id))
      .withAuth(userId)
      .send({ experimentIds: [experiment.id] })
      .expect(StatusCodes.BAD_REQUEST);
  });

  it("returns 403 when onboarding to an experiment the caller is not a member of", async () => {
    const stranger = await testApp.createTestUser({});
    const { experiment } = await testApp.createExperiment({ name: "E", userId });
    const device = await testApp.createIotDevice({ createdBy: stranger, status: "active" });

    await testApp
      .post(onboardPath(device.id))
      .withAuth(stranger)
      .send({ experimentIds: [experiment.id] })
      .expect(StatusCodes.FORBIDDEN);
  });

  it("returns 403 when onboarding another user's device (no grant)", async () => {
    const stranger = await testApp.createTestUser({});
    const device = await testApp.createIotDevice({ createdBy: stranger, status: "active" });

    await testApp
      .post(onboardPath(device.id))
      .withAuth(userId)
      .send({})
      .expect(StatusCodes.FORBIDDEN);
  });

  it("returns 400 for an invalid body", async () => {
    const device = await testApp.createIotDevice({ createdBy: userId, status: "active" });

    await testApp
      .post(onboardPath(device.id))
      .withAuth(userId)
      .send({ experimentIds: ["not-a-uuid"] })
      .expect(StatusCodes.BAD_REQUEST);
  });

  it("returns 401 when unauthenticated", async () => {
    const device = await testApp.createIotDevice({ createdBy: userId, status: "active" });

    await testApp.post(onboardPath(device.id)).send({}).expect(StatusCodes.UNAUTHORIZED);
  });

  it("lets an org admin onboard an org device to an org experiment they are not a member of", async () => {
    const orgAdmin = await testApp.createTestUser({ name: "Org Admin" });
    const device = await testApp.createIotDevice({ createdBy: userId, status: "active" });
    const { experiment } = await testApp.createExperiment({ name: "Org experiment", userId });
    if (!device.organizationId) throw new Error("Device has no owning organization");
    await testApp.addOrganizationMember(device.organizationId, orgAdmin, "admin");

    const response: SuperTestResponse<DeviceOnboardingConfig> = await testApp
      .post(onboardPath(device.id))
      .withAuth(orgAdmin)
      .send({ experimentIds: [experiment.id] })
      .expect(StatusCodes.OK);

    expect(response.body.experiments).toHaveLength(1);
  });

  it("refuses to re-issue a config that would omit inaccessible bindings (403)", async () => {
    const grantee = await testApp.createTestUser({ name: "Device grantee" });
    const device = await testApp.createIotDevice({ createdBy: userId, status: "active" });
    const { experiment } = await testApp.createExperiment({ name: "Private", userId });
    await testApp
      .post(onboardPath(device.id))
      .withAuth(userId)
      .send({ experimentIds: [experiment.id] })
      .expect(StatusCodes.OK);

    await testApp.addResourceGrant({
      resourceType: "device",
      resourceId: device.id,
      granteeType: "user",
      granteeId: grantee,
      role: "admin",
    });

    await testApp
      .post(onboardPath(device.id))
      .withAuth(grantee)
      .send({})
      .expect(StatusCodes.FORBIDDEN);
  });

  it("hides experiments the caller cannot read from a device's experiment list", async () => {
    const device = await testApp.createIotDevice({ createdBy: userId, status: "active" });
    const { experiment } = await testApp.createExperiment({ name: "Private", userId });
    await testApp
      .post(onboardPath(device.id))
      .withAuth(userId)
      .send({ experimentIds: [experiment.id] })
      .expect(StatusCodes.OK);

    // A device viewer grant passes the read guard but conveys nothing about
    // the experiments the device serves: the private binding stays invisible.
    const viewer = await testApp.createTestUser({ name: "Grant viewer" });
    await testApp.addResourceGrant({
      resourceType: "device",
      resourceId: device.id,
      granteeType: "user",
      granteeId: viewer,
      role: "viewer",
    });

    const path = testApp.resolveOrpcPath(contract.iot.listDeviceExperiments, {
      deviceId: device.id,
    });
    const response: SuperTestResponse<DeviceExperimentList> = await testApp
      .get(path)
      .withAuth(viewer)
      .expect(StatusCodes.OK);

    expect(response.body).toEqual([]);
  });

  it("lets an org admin view and detach devices on an org experiment they are not a member of", async () => {
    const orgAdmin = await testApp.createTestUser({ name: "Org Admin" });
    const device = await testApp.createIotDevice({ createdBy: userId, status: "active" });
    const { experiment } = await testApp.createExperiment({ name: "E", userId });
    await testApp
      .post(onboardPath(device.id))
      .withAuth(userId)
      .send({ experimentIds: [experiment.id] })
      .expect(StatusCodes.OK);
    if (!experiment.organizationId) throw new Error("Experiment has no owning organization");
    await testApp.addOrganizationMember(experiment.organizationId, orgAdmin, "admin");

    const listPath = testApp.resolveOrpcPath(contract.experiments.listExperimentDevices, {
      id: experiment.id,
    });
    const listed: SuperTestResponse<ExperimentDevicesOverview> = await testApp
      .get(listPath)
      .withAuth(orgAdmin)
      .expect(StatusCodes.OK);
    expect(listed.body.devices).toHaveLength(1);

    const removePath = testApp.resolveOrpcPath(contract.experiments.removeExperimentDevice, {
      id: experiment.id,
      deviceId: device.id,
    });
    await testApp.delete(removePath).withAuth(orgAdmin).expect(StatusCodes.NO_CONTENT);
  });

  it("serves a device series to an experiment reader, keyed by client id", async () => {
    const device = await testApp.createIotDevice({ createdBy: userId, status: "active" });
    const { experiment } = await testApp.createExperiment({ name: "E", userId });
    vi.spyOn(databricksAdapter, "getExperimentDeviceSeries").mockResolvedValue(
      success([{ bucketStart: "2026-09-01T00:00:00.000Z", count: 7 }]),
    );

    const path = testApp.resolveOrpcPath(contract.experiments.getExperimentDeviceSeries, {
      id: experiment.id,
    });
    const response: SuperTestResponse<ExperimentDeviceSeries> = await testApp
      .get(path)
      .query({
        clientId: device.thingName,
        from: "2026-08-04T12:00:00.000Z",
        to: "2026-09-03T12:00:00.000Z",
        bucket: "day",
      })
      .withAuth(userId)
      .expect(StatusCodes.OK);

    expect(response.body.buckets).toEqual([{ bucketStart: "2026-09-01T00:00:00.000Z", count: 7 }]);
  });

  function readFromStore() {
    const analyticsAdapter: MockAnalyticsAdapter = testApp.module.get(AnalyticsAdapter);
    analyticsAdapter.setFlag(FEATURE_FLAGS.STORE_EXPERIMENT_READS, true);
    const servingStore: ServingStorePort = testApp.module.get(IOT_SERVING_STORE_PORT);
    vi.spyOn(servingStore, "isConfigured").mockReturnValue(true);
    vi.spyOn(servingStore, "hasDeviceEventsLoaded").mockResolvedValue(success(true));
    return {
      servingStore,
      sourceFor: vi.spyOn(testApp.module.get(DeviceDataSourceService), "sourceFor"),
    };
  }

  it("lists the devices from the store once the session user's store flag is on", async () => {
    const { experiment } = await testApp.createExperiment({ name: "E", userId });
    const { servingStore, sourceFor } = readFromStore();
    const store = vi.spyOn(servingStore, "getExperimentPublishers").mockResolvedValue(success([]));
    vi.spyOn(servingStore, "getExperimentDeviceStats").mockResolvedValue(success([]));
    const warehouse = vi.spyOn(databricksAdapter, "getExperimentPublishers");

    await testApp
      .get(
        testApp.resolveOrpcPath(contract.experiments.listExperimentDevices, { id: experiment.id }),
      )
      .withAuth(userId)
      .expect(StatusCodes.OK);

    expect(sourceFor).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: userId }));
    expect(store).toHaveBeenCalledOnce();
    expect(warehouse).not.toHaveBeenCalled();
  });

  it("reads a device series from the store once the session user's store flag is on", async () => {
    const { experiment } = await testApp.createExperiment({ name: "E", userId });
    const { servingStore, sourceFor } = readFromStore();
    const store = vi
      .spyOn(servingStore, "getExperimentDeviceSeries")
      .mockResolvedValue(success([{ bucketStart: "2026-09-01T00:00:00.000Z", count: 4 }]));
    const warehouse = vi.spyOn(databricksAdapter, "getExperimentDeviceSeries");

    const response: SuperTestResponse<ExperimentDeviceSeries> = await testApp
      .get(
        testApp.resolveOrpcPath(contract.experiments.getExperimentDeviceSeries, {
          id: experiment.id,
        }),
      )
      .query({
        clientId: "AMBYTE_A",
        from: "2026-08-04T12:00:00.000Z",
        to: "2026-09-03T12:00:00.000Z",
        bucket: "day",
      })
      .withAuth(userId)
      .expect(StatusCodes.OK);

    expect(response.body.buckets).toEqual([{ bucketStart: "2026-09-01T00:00:00.000Z", count: 4 }]);
    expect(sourceFor).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: userId }));
    expect(store).toHaveBeenCalledOnce();
    expect(warehouse).not.toHaveBeenCalled();
  });

  it("rejects a series range longer than the contract allows (400)", async () => {
    const { experiment } = await testApp.createExperiment({ name: "E", userId });

    const path = testApp.resolveOrpcPath(contract.experiments.getExperimentDeviceSeries, {
      id: experiment.id,
    });
    await testApp
      .get(path)
      .query({
        clientId: "AMBYTE_A",
        from: "2026-01-01T00:00:00.000Z",
        to: "2026-09-03T12:00:00.000Z",
        bucket: "day",
      })
      .withAuth(userId)
      .expect(StatusCodes.BAD_REQUEST);
  });

  describe("device action access", () => {
    async function grantDevice(deviceId: string, role: "viewer" | "admin") {
      const grantee = await testApp.createTestUser({});
      await testApp.addResourceGrant({
        resourceType: "device",
        resourceId: deviceId,
        granteeType: "user",
        granteeId: grantee,
        role,
      });

      return grantee;
    }

    it("refuses a Can view grantee onboarding (403) and onboards for a Can edit grantee (200)", async () => {
      const device = await testApp.createIotDevice({ createdBy: userId, status: "active" });
      const viewer = await grantDevice(device.id, "viewer");
      const editor = await grantDevice(device.id, "admin");
      const { experiment: viewerExperiment } = await testApp.createExperiment({
        name: "Viewer's",
        userId: viewer,
      });
      const { experiment: editorExperiment } = await testApp.createExperiment({
        name: "Editor's",
        userId: editor,
      });

      await testApp
        .post(onboardPath(device.id))
        .withAuth(viewer)
        .send({ experimentIds: [viewerExperiment.id] })
        .expect(StatusCodes.FORBIDDEN);
      await testApp
        .post(onboardPath(device.id))
        .withAuth(editor)
        .send({ experimentIds: [editorExperiment.id] })
        .expect(StatusCodes.OK);
    });

    it("lets a Can view grantee and a Can edit grantee list the experiments a device serves (200)", async () => {
      const device = await testApp.createIotDevice({ createdBy: userId, status: "active" });
      const path = testApp.resolveOrpcPath(contract.iot.listDeviceExperiments, {
        deviceId: device.id,
      });

      for (const role of ["viewer", "admin"] as const) {
        const grantee = await grantDevice(device.id, role);

        await testApp.get(path).withAuth(grantee).expect(StatusCodes.OK);
      }
    });
  });
});
