import type { IotFleetMonitoring } from "@repo/api/domains/iot/iot.schema";

import { DatabricksAdapter } from "../../../../common/modules/databricks/databricks.adapter";
import { assertSuccess, success, failure, AppError } from "../../../../common/utils/fp-utils";
import { TestHarness } from "../../../../test/test-harness";
import type { DeviceReads } from "../../../core/ports/device-reads.port";
import { IOT_SERVING_STORE_PORT } from "../../../core/ports/serving-store.port";
import type { ServingStorePort } from "../../../core/ports/serving-store.port";
import { GetIotFleetMonitoringUseCase } from "./get-iot-fleet-monitoring";

const WINDOW = {
  from: "2026-08-17T00:00:00.000Z",
  to: "2026-08-18T00:00:00.000Z",
  bucket: "hour",
} as const;

describe("GetIotFleetMonitoringUseCase", () => {
  const testApp = TestHarness.App;
  let useCase: GetIotFleetMonitoringUseCase;
  let databricksAdapter: DatabricksAdapter;
  let servingStore: ServingStorePort;
  let userId: string;

  beforeAll(async () => {
    await testApp.setup();
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    userId = await testApp.createTestUser({ name: "Fleet Owner" });
    useCase = testApp.module.get(GetIotFleetMonitoringUseCase);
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
  });

  it("joins the warehouse facts onto the caller's devices by thing name", async () => {
    const device = await testApp.createIotDevice({ createdBy: userId, name: "Gateway" });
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
          eventType: "connected",
          eventTimestamp: "2026-08-17T09:00:00.000Z",
          disconnectReason: null,
        },
      ]),
    );

    const result = await useCase.execute(userId, WINDOW, "warehouse");

    assertSuccess(result);
    expect(result.value.devices).toEqual([
      { deviceId: device.id, lastDataAt: "2026-08-18T10:00:00.000Z" },
    ]);
    expect(result.value.throughput).toEqual([
      { bucketStart: "2026-08-17T10:00:00.000Z", deviceId: device.id, count: 4 },
      // A row for a thing outside the fleet cannot be attributed.
      { bucketStart: "2026-08-17T11:00:00.000Z", deviceId: null, count: 9 },
    ]);
    expect(result.value.events).toEqual([
      {
        deviceId: device.id,
        eventType: "connected",
        eventTimestamp: "2026-08-17T09:00:00.000Z",
        disconnectReason: null,
      },
    ]);
    expect(result.value.pipelineUnavailable).toBe(false);
  });

  it("answers an empty fleet without touching the warehouse", async () => {
    const activitySpy = vi.spyOn(databricksAdapter, "getDevicesLastActivity");

    const result = await useCase.execute(userId, WINDOW, "warehouse");

    assertSuccess(result);
    expect(result.value).toEqual({
      devices: [],
      throughput: [],
      events: [],
      pipelineUnavailable: false,
    });
    expect(activitySpy).not.toHaveBeenCalled();
  });

  it("degrades a failed warehouse fact to empty and flags the pipeline", async () => {
    const device = await testApp.createIotDevice({ createdBy: userId });
    vi.spyOn(databricksAdapter, "getDevicesLastActivity").mockResolvedValue(
      failure(AppError.internal("warehouse down")),
    );
    vi.spyOn(databricksAdapter, "getDevicesThroughput").mockResolvedValue(success([]));
    vi.spyOn(databricksAdapter, "getDevicesLifecycleEvents").mockResolvedValue(success([]));

    const result = await useCase.execute(userId, WINDOW, "warehouse");

    assertSuccess(result);
    expect(result.value.devices).toEqual([{ deviceId: device.id, lastDataAt: null }]);
    expect(result.value.pipelineUnavailable).toBe(true);
  });

  it("scopes the scan to devices the caller can read, not the whole registry", async () => {
    await testApp.createIotDevice({ createdBy: userId, name: "Mine" });
    const strangerId = await testApp.createTestUser({ name: "Stranger" });
    const strangersDevice = await testApp.createIotDevice({ createdBy: strangerId });

    const throughputSpy = vi
      .spyOn(databricksAdapter, "getDevicesThroughput")
      .mockResolvedValue(success([]));
    vi.spyOn(databricksAdapter, "getDevicesLastActivity").mockResolvedValue(success(new Map()));
    vi.spyOn(databricksAdapter, "getDevicesLifecycleEvents").mockResolvedValue(success([]));

    const result = await useCase.execute(userId, WINDOW, "warehouse");

    assertSuccess(result);
    const scannedThings = throughputSpy.mock.calls[0][0];
    expect(scannedThings).not.toContain(strangersDevice.thingName);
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

  function factsIn(monitoring: IotFleetMonitoring) {
    return {
      lastDataAt: monitoring.devices[0].lastDataAt,
      throughput: monitoring.throughput,
      events: monitoring.events,
    };
  }

  function expectedFacts(deviceId: string, facts: typeof STORE) {
    return {
      lastDataAt: facts.at,
      throughput: [{ bucketStart: facts.at, deviceId, count: facts.count }],
      events: [
        { deviceId, eventType: "connected", eventTimestamp: facts.at, disconnectReason: null },
      ],
    };
  }

  const facts: {
    name: string;
    read: "getDevicesLastActivity" | "getDevicesThroughput" | "getDevicesLifecycleEvents";
    field: "lastDataAt" | "throughput" | "events";
  }[] = [
    { name: "the last activity", read: "getDevicesLastActivity", field: "lastDataAt" },
    { name: "the throughput", read: "getDevicesThroughput", field: "throughput" },
    { name: "the events", read: "getDevicesLifecycleEvents", field: "events" },
  ];

  it("reads every fact from the store and none from the warehouse when the source is the store", async () => {
    const device = await testApp.createIotDevice({ createdBy: userId });
    const store = answerFacts(servingStore, device.thingName, STORE);
    const warehouse = answerFacts(databricksAdapter, device.thingName, WAREHOUSE);

    const result = await useCase.execute(userId, WINDOW, "store");

    assertSuccess(result);
    expect(factsIn(result.value)).toEqual(expectedFacts(device.id, STORE));
    expect(result.value.pipelineUnavailable).toBe(false);
    expect(store.activity).toHaveBeenCalledOnce();
    expect(store.throughput).toHaveBeenCalledOnce();
    expect(store.events).toHaveBeenCalledOnce();
    expect(warehouse.activity).not.toHaveBeenCalled();
    expect(warehouse.throughput).not.toHaveBeenCalled();
    expect(warehouse.events).not.toHaveBeenCalled();
  });

  it.each(facts)(
    "reads every fact again from the warehouse when the store fails to read $name",
    async ({ read }) => {
      const device = await testApp.createIotDevice({ createdBy: userId });
      answerFacts(servingStore, device.thingName, STORE);
      vi.spyOn(servingStore, read).mockResolvedValue(
        failure(AppError.timeout("store timed out", "STORE_TIMEOUT")),
      );
      const warehouse = answerFacts(databricksAdapter, device.thingName, WAREHOUSE);

      const result = await useCase.execute(userId, WINDOW, "store");

      assertSuccess(result);
      expect(factsIn(result.value)).toEqual(expectedFacts(device.id, WAREHOUSE));
      expect(result.value.pipelineUnavailable).toBe(false);
      expect(warehouse.activity).toHaveBeenCalledOnce();
      expect(warehouse.throughput).toHaveBeenCalledOnce();
      expect(warehouse.events).toHaveBeenCalledOnce();
    },
  );

  it.each(facts)(
    "empties only $name when the warehouse fails to read it",
    async ({ read, field }) => {
      const device = await testApp.createIotDevice({ createdBy: userId });
      answerFacts(databricksAdapter, device.thingName, WAREHOUSE);
      vi.spyOn(databricksAdapter, read).mockResolvedValue(
        failure(AppError.internal("warehouse down")),
      );

      const result = await useCase.execute(userId, WINDOW, "warehouse");

      assertSuccess(result);
      expect(factsIn(result.value)).toEqual({
        ...expectedFacts(device.id, WAREHOUSE),
        [field]: field === "lastDataAt" ? null : [],
      });
      expect(result.value.pipelineUnavailable).toBe(true);
    },
  );
});
