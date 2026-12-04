import type { SearchIndexCommandInput } from "@aws-sdk/client-iot";
import { IoTClient, SearchIndexCommand } from "@aws-sdk/client-iot";
import { mockClient } from "aws-sdk-client-mock";

import { AwsAdapter } from "../../../../common/modules/aws/aws.adapter";
import { DatabricksAdapter } from "../../../../common/modules/databricks/databricks.adapter";
import {
  AppError,
  assertFailure,
  assertSuccess,
  failure,
  success,
} from "../../../../common/utils/fp-utils";
import { TestHarness } from "../../../../test/test-harness";
import { IotDeviceGroupRepository } from "../../../core/repositories/iot-device-group.repository";
import { CreateIotDeviceGroupUseCase } from "../create-iot-device-group/create-iot-device-group";
import { GetIotDeviceGroupMonitoringUseCase } from "./get-iot-device-group-monitoring";

const iotMock = mockClient(IoTClient);

const WINDOW = {
  from: "2026-08-17T00:00:00.000Z",
  to: "2026-08-18T00:00:00.000Z",
  bucket: "hour",
} as const;

describe("GetIotDeviceGroupMonitoringUseCase", () => {
  const testApp = TestHarness.App;
  let useCase: GetIotDeviceGroupMonitoringUseCase;
  let groupRepository: IotDeviceGroupRepository;
  let awsAdapter: AwsAdapter;
  let databricksAdapter: DatabricksAdapter;
  let userId: string;

  beforeAll(async () => {
    await testApp.setup();
  });

  beforeEach(async () => {
    iotMock.reset();
    await testApp.beforeEach();
    userId = await testApp.createTestUser({ name: "Fleet Owner" });
    useCase = testApp.module.get(GetIotDeviceGroupMonitoringUseCase);
    groupRepository = testApp.module.get(IotDeviceGroupRepository);
    awsAdapter = testApp.module.get(AwsAdapter);
    databricksAdapter = testApp.module.get(DatabricksAdapter);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    testApp.afterEach();
  });

  afterAll(async () => {
    await testApp.teardown();
    iotMock.restore();
  });

  async function seedGroupWithDevice() {
    const createGroup = testApp.module.get(CreateIotDeviceGroupUseCase);
    const created = await createGroup.execute({ name: "Fleet" }, userId);
    assertSuccess(created);
    const device = await testApp.createIotDevice({ createdBy: userId, name: "Gateway" });
    const added = await groupRepository.addMembers(created.value.id, [device.id], userId);
    assertSuccess(added);
    return { groupId: created.value.id, device };
  }

  function mockHealthyWarehouse() {
    return [
      vi.spyOn(databricksAdapter, "getDevicesLastActivity").mockResolvedValue(success(new Map())),
      vi.spyOn(databricksAdapter, "getDevicesThroughput").mockResolvedValue(success([])),
      vi.spyOn(databricksAdapter, "getDevicesLifecycleEvents").mockResolvedValue(success([])),
      vi.spyOn(databricksAdapter, "getDevicesDataByExperiment").mockResolvedValue(success([])),
      vi.spyOn(databricksAdapter, "getDevicesFirmware").mockResolvedValue(success([])),
    ];
  }

  it("preserves connectivity for 23 members and reuses the snapshot until 30 seconds", async () => {
    const createGroup = testApp.module.get(CreateIotDeviceGroupUseCase);
    const created = await createGroup.execute({ name: "Large fleet" }, userId);
    assertSuccess(created);
    const devices: Awaited<ReturnType<typeof testApp.createIotDevice>>[] = [];
    for (let index = 0; index < 23; index += 1) {
      devices.push(
        await testApp.createIotDevice({
          createdBy: userId,
          thingName: `fleet-${String(index)}`,
        }),
      );
    }
    const added = await groupRepository.addMembers(
      created.value.id,
      devices.map((device) => device.id),
      userId,
    );
    assertSuccess(added);
    iotMock.on(SearchIndexCommand).callsFake((input: SearchIndexCommandInput) => {
      const names = Array.from(
        (input.queryString ?? "").matchAll(/thingName:"([^"]+)"/g),
        (match) => match[1],
      );
      if (names.length > 12) throw new Error("Fleet-index queries support at most 12 terms");
      return {
        things: names.map((thingName) => ({
          thingName,
          connectivity: { connected: true, timestamp: 0 },
        })),
      };
    });
    const warehouseReads = mockHealthyWarehouse();
    const loadedAt = new Date(WINDOW.to).getTime();
    const clock = vi.spyOn(Date, "now").mockReturnValue(loadedAt);

    const result = await useCase.execute(created.value.id, WINDOW);

    assertSuccess(result);
    expect(result.value.pipelineUnavailable).toBe(false);
    expect(result.value.members).toHaveLength(devices.length);
    expect(new Set(result.value.members.map((member) => member.deviceId))).toEqual(
      new Set(devices.map((device) => device.id)),
    );
    for (const member of result.value.members) {
      expect(member.connectivity).toEqual({ connected: true, lastSeenAt: null });
    }
    expect(iotMock.commandCalls(SearchIndexCommand)).toHaveLength(2);
    for (const read of warehouseReads) expect(read).toHaveBeenCalledTimes(1);

    clock.mockReturnValue(loadedAt + 29_999);
    const cached = await useCase.execute(created.value.id, WINDOW);

    assertSuccess(cached);
    expect(cached.value).toEqual(result.value);
    expect(iotMock.commandCalls(SearchIndexCommand)).toHaveLength(2);
    for (const read of warehouseReads) expect(read).toHaveBeenCalledTimes(1);

    clock.mockReturnValue(loadedAt + 30_000);
    const refreshed = await useCase.execute(created.value.id, WINDOW);

    assertSuccess(refreshed);
    expect(refreshed.value).toEqual(result.value);
    expect(iotMock.commandCalls(SearchIndexCommand)).toHaveLength(4);
    for (const read of warehouseReads) expect(read).toHaveBeenCalledTimes(2);
  });

  it("joins fleet-index and warehouse facts onto each member by thing name", async () => {
    const { groupId, device } = await seedGroupWithDevice();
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
        { bucketStart: "2026-08-17T10:00:00.000Z", clientId: device.thingName, count: 4 },
        { bucketStart: "2026-08-17T11:00:00.000Z", clientId: "someone-elses-thing", count: 9 },
      ]),
    );
    vi.spyOn(databricksAdapter, "getDevicesLifecycleEvents").mockResolvedValue(
      success([
        {
          clientId: device.thingName,
          eventType: "disconnected",
          eventTimestamp: "2026-08-17T12:00:00.000Z",
          disconnectReason: "CONNECTION_LOST",
        },
      ]),
    );
    vi.spyOn(databricksAdapter, "getDevicesDataByExperiment").mockResolvedValue(
      success([{ bucketStart: "2026-08-17T10:00:00.000Z", experimentId: null, count: 4 }]),
    );
    vi.spyOn(databricksAdapter, "getDevicesFirmware").mockResolvedValue(
      success([
        { clientId: device.thingName, version: "1.0.0", lastSeen: "2026-08-17T09:00:00.000Z" },
        { clientId: device.thingName, version: "1.1.0", lastSeen: "2026-08-17T11:00:00.000Z" },
      ]),
    );

    const result = await useCase.execute(groupId, WINDOW);

    assertSuccess(result);
    expect(result.value.pipelineUnavailable).toBe(false);
    expect(result.value.members).toHaveLength(1);
    const member = result.value.members[0];
    expect(member.deviceId).toBe(device.id);
    expect(member.connectivity).toEqual({ connected: true, lastSeenAt: null });
    expect(member.lastDataAt).toBe("2026-08-18T10:00:00.000Z");
    // Throughput rows resolve to member device ids; foreign client ids stay null.
    expect(result.value.throughput).toEqual([
      { bucketStart: "2026-08-17T10:00:00.000Z", deviceId: device.id, count: 4 },
      { bucketStart: "2026-08-17T11:00:00.000Z", deviceId: null, count: 9 },
    ]);
    expect(result.value.events).toEqual([
      {
        deviceId: device.id,
        eventType: "disconnected",
        eventTimestamp: "2026-08-17T12:00:00.000Z",
        disconnectReason: "CONNECTION_LOST",
      },
    ]);
    expect(result.value.dataByExperiment).toEqual([
      { bucketStart: "2026-08-17T10:00:00.000Z", experimentId: null, count: 4 },
    ]);
    // Two versions in the window: only the most recently seen one is current.
    expect(result.value.firmware).toEqual([
      { deviceId: device.id, version: "1.1.0", lastSeen: "2026-08-17T11:00:00.000Z" },
    ]);
  });

  it("returns an empty roster without touching AWS or the warehouse", async () => {
    const createGroup = testApp.module.get(CreateIotDeviceGroupUseCase);
    const created = await createGroup.execute({ name: "Empty" }, userId);
    assertSuccess(created);
    const aws = vi.spyOn(awsAdapter, "searchThingsConnectivity");
    const warehouse = vi.spyOn(databricksAdapter, "getDevicesLastActivity");

    const result = await useCase.execute(created.value.id, WINDOW);

    assertSuccess(result);
    expect(result.value).toEqual({
      members: [],
      throughput: [],
      dataByExperiment: [],
      firmware: [],
      events: [],
      pipelineUnavailable: false,
    });
    expect(aws).not.toHaveBeenCalled();
    expect(warehouse).not.toHaveBeenCalled();
  });

  it("retries a failed fleet-index read and caches a successful sparse result", async () => {
    const { groupId } = await seedGroupWithDevice();
    iotMock.on(SearchIndexCommand).rejectsOnce(new Error("index down")).resolves({ things: [] });
    const warehouseReads = mockHealthyWarehouse();

    const result = await useCase.execute(groupId, WINDOW);

    assertSuccess(result);
    expect(result.value.members[0].connectivity).toBeNull();
    expect(result.value.pipelineUnavailable).toBe(false);

    const recovered = await useCase.execute(groupId, WINDOW);
    const cached = await useCase.execute(groupId, WINDOW);
    assertSuccess(recovered);
    assertSuccess(cached);
    expect(cached.value).toEqual(recovered.value);
    expect(recovered.value.members[0].connectivity).toBeNull();
    expect(recovered.value.pipelineUnavailable).toBe(false);
    expect(iotMock.commandCalls(SearchIndexCommand)).toHaveLength(2);
    for (const read of warehouseReads) expect(read).toHaveBeenCalledTimes(2);
  });

  it("retries a failed warehouse lookup within the same window", async () => {
    const { groupId } = await seedGroupWithDevice();
    vi.spyOn(awsAdapter, "searchThingsConnectivity").mockResolvedValue(success(new Map()));
    const activity = vi
      .spyOn(databricksAdapter, "getDevicesLastActivity")
      .mockResolvedValueOnce(failure(AppError.internal("warehouse down")))
      .mockResolvedValue(success(new Map()));
    vi.spyOn(databricksAdapter, "getDevicesThroughput").mockResolvedValue(success([]));
    vi.spyOn(databricksAdapter, "getDevicesLifecycleEvents").mockResolvedValue(success([]));
    vi.spyOn(databricksAdapter, "getDevicesDataByExperiment").mockResolvedValue(success([]));
    vi.spyOn(databricksAdapter, "getDevicesFirmware").mockResolvedValue(success([]));

    const result = await useCase.execute(groupId, WINDOW);

    assertSuccess(result);
    expect(result.value.pipelineUnavailable).toBe(true);
    expect(result.value.members[0].lastDataAt).toBeNull();

    const recovered = await useCase.execute(groupId, WINDOW);
    assertSuccess(recovered);
    expect(recovered.value.pipelineUnavailable).toBe(false);
    expect(activity).toHaveBeenCalledTimes(2);
  });

  it("marks the pipeline unavailable when any grouped scan fails", async () => {
    const { groupId } = await seedGroupWithDevice();
    vi.spyOn(awsAdapter, "searchThingsConnectivity").mockResolvedValue(success(new Map()));
    vi.spyOn(databricksAdapter, "getDevicesLastActivity").mockResolvedValue(success(new Map()));
    vi.spyOn(databricksAdapter, "getDevicesThroughput").mockResolvedValue(
      failure(AppError.internal("throughput down")),
    );
    vi.spyOn(databricksAdapter, "getDevicesDataByExperiment").mockResolvedValue(
      failure(AppError.internal("experiments down")),
    );
    vi.spyOn(databricksAdapter, "getDevicesFirmware").mockResolvedValue(
      failure(AppError.internal("firmware down")),
    );
    vi.spyOn(databricksAdapter, "getDevicesLifecycleEvents").mockResolvedValue(
      failure(AppError.internal("events down")),
    );

    const result = await useCase.execute(groupId, WINDOW);

    assertSuccess(result);
    expect(result.value.pipelineUnavailable).toBe(true);
    expect(result.value.throughput).toEqual([]);
    expect(result.value.dataByExperiment).toEqual([]);
    expect(result.value.firmware).toEqual([]);
    expect(result.value.events).toEqual([]);
  });

  it("degrades instead of truncating when a heuristic ceiling overflows", async () => {
    const { groupId, device } = await seedGroupWithDevice();
    vi.spyOn(awsAdapter, "searchThingsConnectivity").mockResolvedValue(success(new Map()));
    vi.spyOn(databricksAdapter, "getDevicesLastActivity").mockResolvedValue(success(new Map()));
    vi.spyOn(databricksAdapter, "getDevicesThroughput").mockResolvedValue(success([]));
    vi.spyOn(databricksAdapter, "getDevicesLifecycleEvents").mockResolvedValue(success([]));
    // The adapter is asked for limit + 1 rows; echoing the request size back
    // means the ceiling overflowed and the family must not pretend completeness.
    vi.spyOn(databricksAdapter, "getDevicesDataByExperiment").mockImplementationOnce(
      (_t, _f, _to, _b, limit) =>
        Promise.resolve(
          success(
            Array.from({ length: limit }, (_, index) => ({
              bucketStart: "2026-08-17T10:00:00.000Z",
              experimentId: `exp-${String(index)}`,
              count: 1,
            })),
          ),
        ),
    );
    vi.spyOn(databricksAdapter, "getDevicesFirmware").mockImplementationOnce((_t, _f, _to, limit) =>
      Promise.resolve(
        success(
          Array.from({ length: limit }, (_, index) => ({
            clientId: device.thingName,
            version: `1.0.${String(index)}`,
            lastSeen: "2026-08-17T10:00:00.000Z",
          })),
        ),
      ),
    );

    const result = await useCase.execute(groupId, WINDOW);

    assertSuccess(result);
    expect(result.value.pipelineUnavailable).toBe(true);
    expect(result.value.dataByExperiment).toEqual([]);
    expect(result.value.firmware).toEqual([]);

    vi.spyOn(databricksAdapter, "getDevicesDataByExperiment").mockResolvedValue(success([]));
    vi.spyOn(databricksAdapter, "getDevicesFirmware").mockResolvedValue(success([]));
    const recovered = await useCase.execute(groupId, WINDOW);
    assertSuccess(recovered);
    expect(recovered.value.pipelineUnavailable).toBe(false);
  });

  it("propagates a repository failure", async () => {
    vi.spyOn(groupRepository, "listMemberThings").mockResolvedValue(
      failure(AppError.internal("boom")),
    );

    const result = await useCase.execute("11111111-1111-4111-8111-111111111111", WINDOW);

    assertFailure(result);
  });
});
