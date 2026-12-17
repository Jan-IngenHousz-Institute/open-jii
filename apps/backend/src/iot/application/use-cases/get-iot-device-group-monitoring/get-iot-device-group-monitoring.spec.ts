import type { SearchIndexCommandInput } from "@aws-sdk/client-iot";
import { IoTClient, SearchIndexCommand } from "@aws-sdk/client-iot";
import { Logger } from "@nestjs/common";
import { mockClient } from "aws-sdk-client-mock";

import type { IotDeviceGroupMonitoring } from "@repo/api/domains/iot/device-group/iot-device-group.schema";

import { AwsAdapter } from "../../../../common/modules/aws/aws.adapter";
import { DatabricksAdapter } from "../../../../common/modules/databricks/databricks.adapter";
import { ServingStoreClientService } from "../../../../common/modules/serving-store/services/client/client.service";
import {
  AppError,
  assertFailure,
  assertSuccess,
  failure,
  success,
} from "../../../../common/utils/fp-utils";
import { TestHarness } from "../../../../test/test-harness";
import type { DeviceDataSource } from "../../../core/models/device-data.model";
import type { DeviceReads } from "../../../core/ports/device-reads.port";
import { GROUP_MONITORING_CACHE } from "../../../core/ports/group-monitoring-cache.port";
import type { GroupMonitoringCache } from "../../../core/ports/group-monitoring-cache.port";
import { IOT_SERVING_STORE_PORT } from "../../../core/ports/serving-store.port";
import type { ServingStorePort } from "../../../core/ports/serving-store.port";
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
  let servingStore: ServingStorePort;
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
    servingStore = testApp.module.get(IOT_SERVING_STORE_PORT);
    vi.spyOn(servingStore, "hasDeviceEventsLoaded").mockResolvedValue(success(true));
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

  it("preserves connectivity for 23 members and reuses cached reads until 30 seconds", async () => {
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

    const result = await useCase.execute(created.value.id, WINDOW, "warehouse");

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
    const cached = await useCase.execute(created.value.id, WINDOW, "warehouse");

    assertSuccess(cached);
    expect(cached.value).toEqual(result.value);
    expect(iotMock.commandCalls(SearchIndexCommand)).toHaveLength(2);
    for (const read of warehouseReads) expect(read).toHaveBeenCalledTimes(1);

    clock.mockReturnValue(loadedAt + 30_000);
    const refreshed = await useCase.execute(created.value.id, WINDOW, "warehouse");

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

    const result = await useCase.execute(groupId, WINDOW, "warehouse");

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

  const eitherSource: DeviceDataSource[] = ["store", "warehouse"];
  const tiedVersions: { tie: string; shown: string | null; hidden: string | null }[] = [
    { tie: "1.9 and 1.10", hidden: "1.9", shown: "1.10" },
    { tie: "1.04 and 1.4", hidden: "1.04", shown: "1.4" },
    { tie: "1.01 and 1.1", hidden: "1.01", shown: "1.1" },
    { tie: "no version and an empty one", hidden: null, shown: "" },
  ];

  it.each(eitherSource.flatMap((source) => tiedVersions.map((tied) => ({ source, ...tied }))))(
    "shows one firmware from the $source in either row order when a member's $tie were last seen at one time",
    async ({ source, shown, hidden }) => {
      const { groupId, device } = await seedGroupWithDevice();
      vi.spyOn(awsAdapter, "searchThingsConnectivity").mockResolvedValue(success(new Map()));
      const lastSeen = "2026-08-17T10:30:00.000Z";
      const hiddenRow = { clientId: device.thingName, version: hidden, lastSeen };
      const shownRow = { clientId: device.thingName, version: shown, lastSeen };
      const firmware = vi.spyOn(
        source === "store" ? servingStore : databricksAdapter,
        "getDevicesFirmware",
      );

      const answers: IotDeviceGroupMonitoring["firmware"][] = [];
      for (const rows of [
        [hiddenRow, shownRow],
        [shownRow, hiddenRow],
      ]) {
        firmware.mockResolvedValue(success(rows));
        // A new window each time, so neither answer comes from the cache.
        const window = { ...WINDOW, to: `2026-08-18T00:00:0${String(answers.length)}.000Z` };
        const result = await useCase.execute(groupId, window, source);
        assertSuccess(result);
        answers.push(result.value.firmware);
      }

      const current = [{ deviceId: device.id, version: shown, lastSeen }];
      expect(answers).toEqual([current, current]);
    },
  );

  it("returns an empty roster without touching AWS or the warehouse", async () => {
    const createGroup = testApp.module.get(CreateIotDeviceGroupUseCase);
    const created = await createGroup.execute({ name: "Empty" }, userId);
    assertSuccess(created);
    const aws = vi.spyOn(awsAdapter, "searchThingsConnectivity");
    const warehouse = vi.spyOn(databricksAdapter, "getDevicesLastActivity");

    const result = await useCase.execute(created.value.id, WINDOW, "warehouse");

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

    const result = await useCase.execute(groupId, WINDOW, "warehouse");

    assertSuccess(result);
    expect(result.value.members[0].connectivity).toBeNull();
    expect(result.value.pipelineUnavailable).toBe(false);

    const recovered = await useCase.execute(groupId, WINDOW, "warehouse");
    const cached = await useCase.execute(groupId, WINDOW, "warehouse");
    assertSuccess(recovered);
    assertSuccess(cached);
    expect(cached.value).toEqual(recovered.value);
    expect(recovered.value.members[0].connectivity).toBeNull();
    expect(recovered.value.pipelineUnavailable).toBe(false);
    expect(iotMock.commandCalls(SearchIndexCommand)).toHaveLength(2);
    for (const read of warehouseReads) expect(read).toHaveBeenCalledTimes(1);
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

    const result = await useCase.execute(groupId, WINDOW, "warehouse");

    assertSuccess(result);
    expect(result.value.pipelineUnavailable).toBe(true);
    expect(result.value.members[0].lastDataAt).toBeNull();

    const recovered = await useCase.execute(groupId, WINDOW, "warehouse");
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

    const result = await useCase.execute(groupId, WINDOW, "warehouse");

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

    const result = await useCase.execute(groupId, WINDOW, "warehouse");

    assertSuccess(result);
    expect(result.value.pipelineUnavailable).toBe(true);
    expect(result.value.dataByExperiment).toEqual([]);
    expect(result.value.firmware).toEqual([]);

    vi.spyOn(databricksAdapter, "getDevicesDataByExperiment").mockResolvedValue(success([]));
    vi.spyOn(databricksAdapter, "getDevicesFirmware").mockResolvedValue(success([]));
    const recovered = await useCase.execute(groupId, WINDOW, "warehouse");
    assertSuccess(recovered);
    expect(recovered.value.pipelineUnavailable).toBe(false);
  });

  // The store counts a capture sent twice once, so its facts differ from the warehouse's.
  const STORE = { count: 5, at: "2026-08-17T10:00:00.000Z" };
  const WAREHOUSE = { count: 7, at: "2026-08-17T11:00:00.000Z" };

  function answerFacts(reads: DeviceReads, thingName: string, facts: typeof STORE) {
    return {
      activity: vi
        .spyOn(reads, "getDevicesLastActivity")
        .mockResolvedValue(success(new Map([[thingName, facts.at]]))),
      throughput: vi
        .spyOn(reads, "getDevicesThroughput")
        .mockResolvedValue(
          success([{ bucketStart: facts.at, clientId: thingName, count: facts.count }]),
        ),
      dataByExperiment: vi
        .spyOn(reads, "getDevicesDataByExperiment")
        .mockResolvedValue(
          success([{ bucketStart: facts.at, experimentId: "experiment", count: facts.count }]),
        ),
      firmware: vi
        .spyOn(reads, "getDevicesFirmware")
        .mockResolvedValue(
          success([{ clientId: thingName, version: `v${facts.count}`, lastSeen: facts.at }]),
        ),
      events: vi.spyOn(reads, "getDevicesLifecycleEvents").mockResolvedValue(
        success([
          {
            clientId: thingName,
            eventType: "connected",
            eventTimestamp: facts.at,
            disconnectReason: null,
          },
        ]),
      ),
    };
  }

  function factsIn(monitoring: IotDeviceGroupMonitoring) {
    return {
      lastDataAt: monitoring.members[0].lastDataAt,
      throughput: monitoring.throughput,
      dataByExperiment: monitoring.dataByExperiment,
      firmware: monitoring.firmware,
      events: monitoring.events,
    };
  }

  function expectedFacts(deviceId: string, facts: typeof STORE) {
    return {
      lastDataAt: facts.at,
      throughput: [{ bucketStart: facts.at, deviceId, count: facts.count }],
      dataByExperiment: [{ bucketStart: facts.at, experimentId: "experiment", count: facts.count }],
      firmware: [{ deviceId, version: `v${facts.count}`, lastSeen: facts.at }],
      events: [
        { deviceId, eventType: "connected", eventTimestamp: facts.at, disconnectReason: null },
      ],
    };
  }

  const facts: {
    name: string;
    read:
      | "getDevicesLastActivity"
      | "getDevicesThroughput"
      | "getDevicesDataByExperiment"
      | "getDevicesFirmware"
      | "getDevicesLifecycleEvents";
    field: "lastDataAt" | "throughput" | "dataByExperiment" | "firmware" | "events";
  }[] = [
    { name: "the last activity", read: "getDevicesLastActivity", field: "lastDataAt" },
    { name: "the throughput", read: "getDevicesThroughput", field: "throughput" },
    {
      name: "the data by experiment",
      read: "getDevicesDataByExperiment",
      field: "dataByExperiment",
    },
    { name: "the firmware", read: "getDevicesFirmware", field: "firmware" },
    { name: "the events", read: "getDevicesLifecycleEvents", field: "events" },
  ];

  it("reads every fact from the store and none from the warehouse when the source is the store", async () => {
    const { groupId, device } = await seedGroupWithDevice();
    vi.spyOn(awsAdapter, "searchThingsConnectivity").mockResolvedValue(success(new Map()));
    const store = answerFacts(servingStore, device.thingName, STORE);
    const warehouse = answerFacts(databricksAdapter, device.thingName, WAREHOUSE);

    const result = await useCase.execute(groupId, WINDOW, "store");

    assertSuccess(result);
    expect(factsIn(result.value)).toEqual(expectedFacts(device.id, STORE));
    expect(result.value.pipelineUnavailable).toBe(false);
    for (const read of Object.values(store)) {
      expect(read).toHaveBeenCalledOnce();
    }
    for (const read of Object.values(warehouse)) {
      expect(read).not.toHaveBeenCalled();
    }
  });

  it.each(facts)(
    "reads every fact again from the warehouse when the store fails to read $name",
    async ({ read }) => {
      const { groupId, device } = await seedGroupWithDevice();
      const connectivity = vi
        .spyOn(awsAdapter, "searchThingsConnectivity")
        .mockResolvedValue(success(new Map()));
      answerFacts(servingStore, device.thingName, STORE);
      vi.spyOn(servingStore, read).mockResolvedValue(
        failure(AppError.timeout("store timed out", "STORE_TIMEOUT")),
      );
      const warehouse = answerFacts(databricksAdapter, device.thingName, WAREHOUSE);

      const result = await useCase.execute(groupId, WINDOW, "store");

      assertSuccess(result);
      expect(factsIn(result.value)).toEqual(expectedFacts(device.id, WAREHOUSE));
      expect(result.value.pipelineUnavailable).toBe(false);
      for (const warehouseRead of Object.values(warehouse)) {
        expect(warehouseRead).toHaveBeenCalledOnce();
      }
      // Connectivity is no fact of either source, so the warehouse's answer reads it once.
      expect(connectivity).toHaveBeenCalledOnce();
    },
  );

  it.each(facts)(
    "empties only $name when the warehouse fails to read it",
    async ({ read, field }) => {
      const { groupId, device } = await seedGroupWithDevice();
      vi.spyOn(awsAdapter, "searchThingsConnectivity").mockResolvedValue(success(new Map()));
      answerFacts(databricksAdapter, device.thingName, WAREHOUSE);
      vi.spyOn(databricksAdapter, read).mockResolvedValue(
        failure(AppError.internal("warehouse down")),
      );

      const result = await useCase.execute(groupId, WINDOW, "warehouse");

      assertSuccess(result);
      expect(factsIn(result.value)).toEqual({
        ...expectedFacts(device.id, WAREHOUSE),
        [field]: field === "lastDataAt" ? null : [],
      });
      expect(result.value.pipelineUnavailable).toBe(true);
    },
  );

  it("caches a store load and a warehouse load of one group apart", async () => {
    const { groupId, device } = await seedGroupWithDevice();
    vi.spyOn(awsAdapter, "searchThingsConnectivity").mockResolvedValue(success(new Map()));
    const store = answerFacts(servingStore, device.thingName, STORE);
    const warehouse = answerFacts(databricksAdapter, device.thingName, WAREHOUSE);
    const sources: DeviceDataSource[] = ["store", "warehouse", "store", "warehouse"];

    const counts: (number | undefined)[] = [];
    for (const source of sources) {
      const load = await useCase.execute(groupId, WINDOW, source);
      assertSuccess(load);
      counts.push(load.value.throughput[0]?.count);
    }

    expect(counts).toEqual([STORE.count, WAREHOUSE.count, STORE.count, WAREHOUSE.count]);
    expect(store.throughput).toHaveBeenCalledOnce();
    expect(warehouse.throughput).toHaveBeenCalledOnce();
  });

  it("runs one warehouse load and one fleet-index read for concurrent cold requests of one group", async () => {
    const { groupId, device } = await seedGroupWithDevice();
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const connectivity = vi
      .spyOn(awsAdapter, "searchThingsConnectivity")
      .mockImplementation(async () => {
        await held;
        return success(new Map());
      });
    const warehouse = answerFacts(databricksAdapter, device.thingName, WAREHOUSE);
    warehouse.throughput.mockImplementation(async () => {
      await held;
      return success([
        { bucketStart: WAREHOUSE.at, clientId: device.thingName, count: WAREHOUSE.count },
      ]);
    });
    const cache = testApp.module.get<GroupMonitoringCache>(GROUP_MONITORING_CACHE);
    const factsLoads = vi.spyOn(cache, "getOrLoadFacts");
    const connectivityLoads = vi.spyOn(cache, "getOrLoadConnectivity");
    const requests = 6;

    const loads = Array.from({ length: requests }, () =>
      useCase.execute(groupId, WINDOW, "warehouse"),
    );
    await vi.waitFor(() => {
      expect(factsLoads).toHaveBeenCalledTimes(requests);
      expect(connectivityLoads).toHaveBeenCalledTimes(requests);
    });
    release();
    const results = await Promise.all(loads);

    for (const result of results) {
      assertSuccess(result);
      expect(factsIn(result.value)).toEqual(expectedFacts(device.id, WAREHOUSE));
    }
    for (const read of Object.values(warehouse)) {
      expect(read).toHaveBeenCalledOnce();
    }
    expect(connectivity).toHaveBeenCalledOnce();
  });

  it("reads the store again on the next request after a failed store load", async () => {
    const { groupId, device } = await seedGroupWithDevice();
    vi.spyOn(awsAdapter, "searchThingsConnectivity").mockResolvedValue(success(new Map()));
    const store = answerFacts(servingStore, device.thingName, STORE);
    store.throughput.mockResolvedValueOnce(
      failure(AppError.timeout("store timed out", "STORE_TIMEOUT")),
    );
    answerFacts(databricksAdapter, device.thingName, WAREHOUSE);

    const failed = await useCase.execute(groupId, WINDOW, "store");
    const next = await useCase.execute(groupId, WINDOW, "store");

    assertSuccess(failed);
    assertSuccess(next);
    expect(failed.value.throughput[0]?.count).toBe(WAREHOUSE.count);
    expect(next.value.throughput[0]?.count).toBe(STORE.count);
    expect(store.throughput).toHaveBeenCalledTimes(2);
  });

  it("answers a store request from the cached warehouse answer while the store keeps failing", async () => {
    const { groupId, device } = await seedGroupWithDevice();
    vi.spyOn(awsAdapter, "searchThingsConnectivity").mockResolvedValue(success(new Map()));
    const store = answerFacts(servingStore, device.thingName, STORE);
    store.throughput.mockResolvedValue(
      failure(AppError.timeout("store timed out", "STORE_TIMEOUT")),
    );
    const warehouse = answerFacts(databricksAdapter, device.thingName, WAREHOUSE);

    const first = await useCase.execute(groupId, WINDOW, "store");
    const second = await useCase.execute(groupId, WINDOW, "store", { page: 2 });

    assertSuccess(first);
    assertSuccess(second);
    expect(factsIn(first.value)).toEqual(expectedFacts(device.id, WAREHOUSE));
    expect(second.value.throughput).toEqual(first.value.throughput);
    expect(store.throughput).toHaveBeenCalledTimes(2);
    for (const read of Object.values(warehouse)) {
      expect(read).toHaveBeenCalledOnce();
    }
  });

  it("degrades instead of truncating when the store's answer overflows a heuristic ceiling", async () => {
    const { groupId, device } = await seedGroupWithDevice();
    vi.spyOn(awsAdapter, "searchThingsConnectivity").mockResolvedValue(success(new Map()));
    answerFacts(servingStore, device.thingName, STORE);
    const warehouse = answerFacts(databricksAdapter, device.thingName, WAREHOUSE);
    vi.spyOn(servingStore, "getDevicesDataByExperiment").mockImplementation(
      (_t, _f, _to, _b, limit) =>
        Promise.resolve(
          success(
            Array.from({ length: limit }, (_, index) => ({
              bucketStart: STORE.at,
              experimentId: `exp-${String(index)}`,
              count: 1,
            })),
          ),
        ),
    );
    vi.spyOn(servingStore, "getDevicesFirmware").mockImplementation((_t, _f, _to, limit) =>
      Promise.resolve(
        success(
          Array.from({ length: limit }, (_, index) => ({
            clientId: device.thingName,
            version: `1.0.${String(index)}`,
            lastSeen: STORE.at,
          })),
        ),
      ),
    );

    const result = await useCase.execute(groupId, WINDOW, "store");

    assertSuccess(result);
    expect(factsIn(result.value)).toEqual({
      ...expectedFacts(device.id, STORE),
      dataByExperiment: [],
      firmware: [],
    });
    expect(result.value.pipelineUnavailable).toBe(true);
    expect(warehouse.dataByExperiment).not.toHaveBeenCalled();
    expect(warehouse.firmware).not.toHaveBeenCalled();
  });

  describe("against a store on a clock", () => {
    const CANCELLED = AppError.timeout("cancelled", "STORE_CANCELLED");
    let startedAt: number;

    // Every store read answers 2.5 s after it is sent, or fails the moment its request gives up.
    function storeAnswersAfter2500Ms(thingName: string) {
      vi.spyOn(testApp.module.get(ServingStoreClientService), "query").mockImplementation(
        (sql, _settings, signal) =>
          new Promise((resolve) => {
            const rows = sql.includes("AS bucket_start, client_id, count()")
              ? [["2026-08-17 10:00:00.000", thingName, STORE.count]]
              : sql.includes("max(last_data_at)")
                ? [[thingName, "2026-08-17 10:00:00.000"]]
                : [];
            const answer = setTimeout(() => resolve(success({ rows })), 2_500);
            signal?.addEventListener("abort", () => {
              clearTimeout(answer);
              resolve(failure(CANCELLED));
            });
          }),
      );
    }

    function answered(request: ReturnType<GetIotDeviceGroupMonitoringUseCase["execute"]>) {
      return request.then((result) => ({ result, at: Date.now() - startedAt }));
    }

    beforeEach(() => {
      vi.spyOn(Logger.prototype, "warn").mockImplementation(() => undefined);
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it("answers a request that joins another's store load from its own store read", async () => {
      const { groupId, device } = await seedGroupWithDevice();
      // Postgres and the fleet index answer at once, so only the store's clock decides.
      const members = await groupRepository.listMemberThings(groupId);
      vi.spyOn(groupRepository, "listMemberThings").mockResolvedValue(members);
      vi.spyOn(awsAdapter, "searchThingsConnectivity").mockResolvedValue(success(new Map()));
      const warehouse = answerFacts(databricksAdapter, device.thingName, WAREHOUSE);
      storeAnswersAfter2500Ms(device.thingName);
      vi.spyOn(servingStore, "hasDeviceEventsLoaded").mockImplementationOnce(
        () => new Promise((resolve) => setTimeout(() => resolve(success(true)), 3_000)),
      );
      vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
      startedAt = Date.now();

      // The first request's store reads start at 3 s, and the second request arrives at 4 s.
      const first = answered(useCase.execute(groupId, WINDOW, "store"));
      await vi.advanceTimersByTimeAsync(4_000);
      const second = answered(useCase.execute(groupId, WINDOW, "store"));
      await vi.advanceTimersByTimeAsync(10_000);

      const [a, b] = await Promise.all([first, second]);
      assertSuccess(a.result);
      assertSuccess(b.result);
      expect(a.at).toBe(5_000);
      expect(a.result.value.throughput[0]?.count).toBe(WAREHOUSE.count);
      expect(b.at).toBe(6_500);
      expect(b.result.value.throughput[0]?.count).toBe(STORE.count);
      expect(warehouse.throughput).toHaveBeenCalledOnce();
    });
  });

  it("propagates a repository failure", async () => {
    vi.spyOn(groupRepository, "listMemberThings").mockResolvedValue(
      failure(AppError.internal("boom")),
    );

    const result = await useCase.execute(
      "11111111-1111-4111-8111-111111111111",
      WINDOW,
      "warehouse",
    );

    assertFailure(result);
  });
});
