import { faker } from "@faker-js/faker";
import { Logger } from "@nestjs/common";

import { DatabricksAdapter } from "../../../../common/modules/databricks/databricks.adapter";
import { ServingStoreClientService } from "../../../../common/modules/serving-store/services/client/client.service";
import {
  AppError,
  assertFailure,
  assertSuccess,
  failure,
  success,
} from "../../../../common/utils/fp-utils";
import type { Result } from "../../../../common/utils/fp-utils";
import { ExperimentRepository } from "../../../../experiments/core/repositories/experiment.repository";
import { testStoreAdmin } from "../../../../test/store-admin";
import { TestHarness } from "../../../../test/test-harness";
import { WorkbookVersionRepository } from "../../../../workbooks/core/repositories/workbook-version.repository";
import type { DeviceReads } from "../../../core/ports/device-reads.port";
import { IOT_SERVING_STORE_PORT } from "../../../core/ports/serving-store.port";
import type { ServingStorePort } from "../../../core/ports/serving-store.port";
import { IotDeviceRepository } from "../../../core/repositories/iot-device.repository";
import { GetDeviceMonitoringUseCase } from "./get-device-monitoring";

const FROM = "2026-08-13T00:00:00.000Z";
const TO = "2026-08-13T12:00:00.000Z";

describe("GetDeviceMonitoringUseCase", () => {
  const testApp = TestHarness.App;
  let useCase: GetDeviceMonitoringUseCase;
  let databricksAdapter: DatabricksAdapter;
  let servingStore: ServingStorePort;
  let userId: string;

  beforeAll(async () => {
    await testApp.setup();
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    userId = await testApp.createTestUser({ name: "Owner" });
    useCase = testApp.module.get(GetDeviceMonitoringUseCase);
    databricksAdapter = testApp.module.get(DatabricksAdapter);
    servingStore = testApp.module.get(IOT_SERVING_STORE_PORT);
    vi.spyOn(servingStore, "hasDeviceEventsLoaded").mockResolvedValue(success(true));
    vi.spyOn(databricksAdapter, "getDeviceExperimentIds").mockResolvedValue(success([]));
    vi.spyOn(databricksAdapter, "getDeviceLifecycleEvents").mockResolvedValue(success([]));
    vi.spyOn(databricksAdapter, "getDeviceThroughput").mockResolvedValue(success([]));
    vi.spyOn(databricksAdapter, "getDeviceBatterySeries").mockResolvedValue(success([]));
    vi.spyOn(databricksAdapter, "getDevicePower").mockResolvedValue(
      success({ latest: null, lastValidBattery: null }),
    );
    vi.spyOn(databricksAdapter, "getDevicePayloadBreakdown").mockResolvedValue(success([]));
    vi.spyOn(databricksAdapter, "getDeviceMacroBreakdown").mockResolvedValue(success([]));
    vi.spyOn(databricksAdapter, "getDeviceFirmwareHistory").mockResolvedValue(success([]));
    vi.spyOn(databricksAdapter, "getDeviceRecentMeasurements").mockResolvedValue(success([]));
  });

  afterEach(() => {
    vi.restoreAllMocks();
    testApp.afterEach();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  it("assembles all sections against the device's thing name", async () => {
    const device = await testApp.createIotDevice({ createdBy: userId });
    const experimentId = faker.string.uuid();
    const events = vi.spyOn(databricksAdapter, "getDeviceLifecycleEvents");
    vi.spyOn(databricksAdapter, "getDeviceThroughput").mockResolvedValue(
      success([{ bucketStart: "2026-08-13T01:00:00.000Z", experimentId, count: 12 }]),
    );
    vi.spyOn(databricksAdapter, "getDeviceBatterySeries").mockResolvedValue(
      success([
        { bucketStart: "2026-08-13T01:00:00.000Z", averageBattery: 88 },
        { bucketStart: null, averageBattery: null },
      ]),
    );

    const result = await useCase.execute(device.id, FROM, TO, "hour", userId, "warehouse");

    assertSuccess(result);
    expect(result.value.bucket).toBe("hour");
    expect(result.value.throughput).toEqual([
      { bucketStart: "2026-08-13T01:00:00.000Z", experimentId, count: 12 },
    ]);
    expect(result.value.battery).toEqual([
      { bucketStart: "2026-08-13T01:00:00.000Z", averageBattery: 88 },
    ]);
    expect(result.value.payload.totalMeasurements).toBe(0);
    expect(events).toHaveBeenCalledWith(device.thingName, FROM, TO, 1001);
  });

  it("fails loudly when any section fails, so the dashboard shows a real error", async () => {
    const device = await testApp.createIotDevice({ createdBy: userId });
    vi.spyOn(databricksAdapter, "getDeviceThroughput").mockResolvedValue(
      failure(AppError.internal("warehouse down")),
    );

    const result = await useCase.execute(device.id, FROM, TO, "hour", userId, "warehouse");

    assertFailure(result);
  });

  it("fails loudly when the device's experiments cannot be read", async () => {
    const device = await testApp.createIotDevice({ createdBy: userId });
    const throughput = vi.spyOn(databricksAdapter, "getDeviceThroughput");
    vi.spyOn(databricksAdapter, "getDeviceExperimentIds").mockResolvedValue(
      failure(AppError.internal("warehouse down")),
    );

    const result = await useCase.execute(device.id, FROM, TO, "hour", userId, "warehouse");

    assertFailure(result);
    expect(throughput).not.toHaveBeenCalled();
  });

  it("reads every section but the session log from the experiments the caller can read", async () => {
    const device = await testApp.createIotDevice({ createdBy: userId, deviceType: "ambyte" });
    const { experiment: readable } = await testApp.createExperiment({ name: "Readable", userId });
    const otherOwner = await testApp.createTestUser({ name: "Other owner" });
    const { experiment: hidden } = await testApp.createExperiment({
      name: "Hidden",
      userId: otherOwner,
    });
    vi.spyOn(databricksAdapter, "getDeviceExperimentIds").mockResolvedValue(
      success([readable.id, hidden.id]),
    );
    const events = vi.spyOn(databricksAdapter, "getDeviceLifecycleEvents");
    const scopedReads = [
      vi.spyOn(databricksAdapter, "getDeviceThroughput"),
      vi.spyOn(databricksAdapter, "getDeviceBatterySeries"),
      vi.spyOn(databricksAdapter, "getDevicePower"),
      vi.spyOn(databricksAdapter, "getDevicePayloadBreakdown"),
      vi.spyOn(databricksAdapter, "getDeviceMacroBreakdown"),
      vi.spyOn(databricksAdapter, "getDeviceFirmwareHistory"),
      vi.spyOn(databricksAdapter, "getDeviceRecentMeasurements"),
    ];

    const result = await useCase.execute(device.id, FROM, TO, "hour", userId, "warehouse");

    assertSuccess(result);
    for (const read of scopedReads) {
      expect(read.mock.calls[0][1]).toEqual([readable.id]);
    }
    expect(events).toHaveBeenCalledWith(device.thingName, FROM, TO, 1001);
  });

  it("authorizes power using warehouse claims when the store is behind", async () => {
    const device = await testApp.createIotDevice({ createdBy: userId, deviceType: "ambyte" });
    const { experiment: stored } = await testApp.createExperiment({ name: "Stored", userId });
    const { experiment: newer } = await testApp.createExperiment({ name: "Newer", userId });
    const otherOwner = await testApp.createTestUser({ name: "Other owner" });
    const { experiment: hidden } = await testApp.createExperiment({
      name: "Hidden",
      userId: otherOwner,
    });
    const warehouseClaims = vi
      .spyOn(databricksAdapter, "getDeviceExperimentIds")
      .mockResolvedValue(success([stored.id, newer.id, hidden.id]));
    const power = {
      latest: null,
      lastValidBattery: { capturedAt: "2026-08-13T02:00:00.000Z", batteryV: 3.8 },
    };
    const powerRead = vi
      .spyOn(databricksAdapter, "getDevicePower")
      .mockResolvedValue(success(power));

    const admin = testStoreAdmin();
    try {
      await admin.insert({
        table: "measurements",
        values: [
          {
            id: 1,
            client_id: device.thingName,
            experiment_id: stored.id,
            timestamp: "2026-08-13 01:00:00",
            _commit_version: 1,
            _commit_timestamp: "2026-08-13 01:01:00",
          },
        ],
        format: "JSONEachRow",
      });

      const result = await useCase.execute(device.id, FROM, TO, "hour", userId, "store");

      assertSuccess(result);
      expect(result.value.throughput).toEqual([
        { bucketStart: "2026-08-13T01:00:00.000Z", experimentId: stored.id, count: 1 },
      ]);
      expect(result.value.power).toEqual(power);
      expect(powerRead).toHaveBeenCalledExactlyOnceWith(
        device.thingName,
        [stored.id, newer.id],
        FROM,
        TO,
        expect.any(Number),
      );

      warehouseClaims.mockResolvedValue(failure(AppError.internal("warehouse unavailable")));
      const withoutPower = await useCase.execute(device.id, FROM, TO, "hour", userId, "store");

      assertSuccess(withoutPower);
      expect(withoutPower.value.throughput).toEqual(result.value.throughput);
      expect(withoutPower.value.power).toBeUndefined();
      expect(powerRead).toHaveBeenCalledOnce();
    } finally {
      await admin.close();
    }
  });

  it("fails loudly when the session log fails", async () => {
    const device = await testApp.createIotDevice({ createdBy: userId, deviceType: "ambyte" });
    vi.spyOn(databricksAdapter, "getDeviceLifecycleEvents").mockResolvedValue(
      failure(AppError.internal("warehouse down")),
    );

    const result = await useCase.execute(device.id, FROM, TO, "hour", userId, "warehouse");

    assertFailure(result);
  });

  it("fails loudly when the battery series fails", async () => {
    const device = await testApp.createIotDevice({ createdBy: userId });
    vi.spyOn(databricksAdapter, "getDeviceBatterySeries").mockResolvedValue(
      failure(AppError.internal("warehouse down")),
    );

    const result = await useCase.execute(device.id, FROM, TO, "hour", userId, "warehouse");

    assertFailure(result);
  });

  it("fails loudly when the payload breakdown fails", async () => {
    const device = await testApp.createIotDevice({ createdBy: userId });
    vi.spyOn(databricksAdapter, "getDevicePayloadBreakdown").mockResolvedValue(
      failure(AppError.internal("warehouse down")),
    );

    const result = await useCase.execute(device.id, FROM, TO, "hour", userId, "warehouse");

    assertFailure(result);
  });

  it("fails loudly when the measurement log fails", async () => {
    const device = await testApp.createIotDevice({ createdBy: userId });
    vi.spyOn(databricksAdapter, "getDeviceRecentMeasurements").mockResolvedValue(
      failure(AppError.internal("warehouse down")),
    );

    const result = await useCase.execute(device.id, FROM, TO, "hour", userId, "warehouse");

    assertFailure(result);
  });

  it("returns 404 for a missing device", async () => {
    const result = await useCase.execute(
      faker.string.uuid(),
      FROM,
      TO,
      "hour",
      userId,
      "warehouse",
    );

    assertFailure(result);
    expect(result.error.statusCode).toBe(404);
  });

  it("reads every section again from the warehouse when the store fails one", async () => {
    const device = await testApp.createIotDevice({ createdBy: userId, deviceType: "ambyte" });
    const experimentId = faker.string.uuid();
    const storeThroughput = [{ bucketStart: "2026-08-13T01:00:00.000Z", experimentId, count: 11 }];
    const warehouseThroughput = [{ ...storeThroughput[0], count: 12 }];
    vi.spyOn(servingStore, "getDeviceExperimentIds").mockResolvedValue(success([]));
    vi.spyOn(servingStore, "getDeviceLifecycleEvents").mockResolvedValue(success([]));
    vi.spyOn(servingStore, "getDeviceThroughput").mockResolvedValue(success(storeThroughput));
    vi.spyOn(servingStore, "getDeviceBatterySeries").mockResolvedValue(
      failure(AppError.timeout("store timed out", "STORE_TIMEOUT")),
    );
    vi.spyOn(servingStore, "getDevicePayloadBreakdown").mockResolvedValue(success([]));
    vi.spyOn(servingStore, "getDeviceMacroBreakdown").mockResolvedValue(success([]));
    vi.spyOn(servingStore, "getDeviceFirmwareHistory").mockResolvedValue(success([]));
    vi.spyOn(servingStore, "getDeviceRecentMeasurements").mockResolvedValue(success([]));
    const powerRead = vi.spyOn(databricksAdapter, "getDevicePower");
    const warehouseReads = [
      vi.spyOn(databricksAdapter, "getDeviceExperimentIds"),
      vi.spyOn(databricksAdapter, "getDeviceLifecycleEvents"),
      vi
        .spyOn(databricksAdapter, "getDeviceThroughput")
        .mockResolvedValue(success(warehouseThroughput)),
      vi.spyOn(databricksAdapter, "getDeviceBatterySeries"),
      vi.spyOn(databricksAdapter, "getDevicePayloadBreakdown"),
      vi.spyOn(databricksAdapter, "getDeviceMacroBreakdown"),
      vi.spyOn(databricksAdapter, "getDeviceFirmwareHistory"),
      vi.spyOn(databricksAdapter, "getDeviceRecentMeasurements"),
    ];

    const result = await useCase.execute(device.id, FROM, TO, "hour", userId, "store");

    assertSuccess(result);
    expect(result.value.throughput).toEqual(warehouseThroughput);
    expect(result.value.power).toEqual({ latest: null, lastValidBattery: null });
    expect(powerRead).toHaveBeenCalledOnce();
    for (const read of warehouseReads) {
      expect(read).toHaveBeenCalledOnce();
    }
  });

  it("returns a Postgres failure as it is, though a store read beside it failed too", async () => {
    const device = await testApp.createIotDevice({ createdBy: userId });
    const breakdown = {
      deviceVersion: null,
      protocolId: null,
      workbookVersionId: "not-a-version-id",
      workbookRunId: null,
      count: 1,
      withGps: 0,
      withBattery: 0,
    };
    vi.spyOn(servingStore, "getDeviceExperimentIds").mockResolvedValue(success([]));
    vi.spyOn(servingStore, "getDeviceLifecycleEvents").mockResolvedValue(success([]));
    vi.spyOn(servingStore, "getDeviceThroughput").mockResolvedValue(success([]));
    vi.spyOn(servingStore, "getDeviceBatterySeries").mockResolvedValue(
      failure(AppError.timeout("store timed out", "STORE_TIMEOUT")),
    );
    vi.spyOn(servingStore, "getDevicePayloadBreakdown").mockResolvedValue(success([breakdown]));
    vi.spyOn(servingStore, "getDeviceMacroBreakdown").mockResolvedValue(success([]));
    vi.spyOn(servingStore, "getDeviceFirmwareHistory").mockResolvedValue(success([]));
    vi.spyOn(servingStore, "getDeviceRecentMeasurements").mockResolvedValue(success([]));
    const warehouse = vi.spyOn(databricksAdapter, "getDeviceExperimentIds");

    const result = await useCase.execute(device.id, FROM, TO, "hour", userId, "store");

    assertFailure(result);
    expect(result.error.code).toBe("REPOSITORY_ERROR");
    expect(warehouse).not.toHaveBeenCalled();
  });

  it("reads every section from the store, not the warehouse, when the source is the store", async () => {
    const device = await testApp.createIotDevice({ createdBy: userId });
    const experimentId = faker.string.uuid();
    const events = [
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
    ];
    const throughput = [{ bucketStart: "2026-08-13T01:00:00.000Z", experimentId, count: 12 }];
    const battery = [{ bucketStart: "2026-08-13T01:00:00.000Z", averageBattery: 88 }];
    const breakdown = [
      {
        deviceVersion: "2.1",
        protocolId: "p1",
        workbookVersionId: null,
        workbookRunId: "wr1",
        count: 12,
        withGps: 3,
        withBattery: 12,
      },
    ];
    const firmware = [
      {
        version: "2.1",
        firstSeen: "2026-08-13T01:05:00.000Z",
        lastSeen: "2026-08-13T01:55:00.000Z",
        count: 12,
      },
    ];
    const measurements = [
      {
        timestamp: "2026-08-13T01:55:00.000Z",
        experimentId,
        protocolId: "p1",
        workbookVersionId: null,
        deviceVersion: "2.1",
        battery: 88,
        latitude: 52.1,
        longitude: 5.1,
        sample: '{"par":120}',
      },
    ];
    const answerWith = (reads: DeviceReads) => [
      vi.spyOn(reads, "getDeviceExperimentIds").mockResolvedValue(success([experimentId])),
      vi.spyOn(reads, "getDeviceLifecycleEvents").mockResolvedValue(success(events)),
      vi.spyOn(reads, "getDeviceThroughput").mockResolvedValue(success(throughput)),
      vi.spyOn(reads, "getDeviceBatterySeries").mockResolvedValue(success(battery)),
      vi.spyOn(reads, "getDevicePayloadBreakdown").mockResolvedValue(success(breakdown)),
      vi
        .spyOn(reads, "getDeviceMacroBreakdown")
        .mockResolvedValue(success([{ macroId: "m1", count: 12 }])),
      vi.spyOn(reads, "getDeviceFirmwareHistory").mockResolvedValue(success(firmware)),
      vi.spyOn(reads, "getDeviceRecentMeasurements").mockResolvedValue(success(measurements)),
    ];
    const warehouseReads = answerWith(databricksAdapter);
    const storeReads = answerWith(servingStore);

    const fromWarehouse = await useCase.execute(device.id, FROM, TO, "hour", userId, "warehouse");
    const fromStore = await useCase.execute(device.id, FROM, TO, "hour", userId, "store");

    assertSuccess(fromWarehouse);
    assertSuccess(fromStore);
    expect(fromStore.value).toEqual(fromWarehouse.value);
    expect(fromStore.value.recentMeasurements).toEqual(measurements);
    for (const read of [...warehouseReads, ...storeReads]) {
      expect(read).toHaveBeenCalledOnce();
    }
    for (const read of storeReads) {
      expect(read.mock.calls[0][0]).toBe(device.thingName);
    }
  });

  it("reads nothing from the store for a device that does not exist", async () => {
    const store = vi.spyOn(servingStore, "getDeviceThroughput");

    const result = await useCase.execute(faker.string.uuid(), FROM, TO, "hour", userId, "store");

    assertFailure(result);
    expect(result.error.statusCode).toBe(404);
    expect(store).not.toHaveBeenCalled();
  });

  it("logs the source a device page reads from", async () => {
    const logSpy = vi.spyOn(Logger.prototype, "log").mockImplementation(() => undefined);

    await useCase.execute(faker.string.uuid(), FROM, TO, "hour", userId, "store");

    expect(logSpy).toHaveBeenCalledWith(
      expect.objectContaining({ operation: "getDeviceMonitoring", source: "store" }),
    );
  });

  it("sends the store nothing more once the request it read for has been answered", async () => {
    const thingName = `thing-${faker.string.alphanumeric(16)}`;
    const device = await testApp.createIotDevice({ createdBy: userId, thingName });
    let releaseLookup: () => void = () => undefined;
    vi.spyOn(testApp.module.get(ExperimentRepository), "findReadableIds")
      .mockReturnValueOnce(
        new Promise<Result<string[]>>((resolve) => {
          releaseLookup = () => resolve(success([]));
        }),
      )
      .mockResolvedValue(success([]));
    vi.spyOn(Logger.prototype, "warn").mockImplementation(() => undefined);
    const query = vi.spyOn(testApp.module.get(ServingStoreClientService), "query");

    const result = await useCase.execute(device.id, FROM, TO, "hour", userId, "store");
    releaseLookup();
    await vi.waitFor(() => expect(query).toHaveBeenCalledTimes(8));
    const admin = testStoreAdmin();
    await admin.command({ query: "SYSTEM FLUSH LOGS" });
    const logged = await admin.query({
      query: `SELECT query FROM system.query_log WHERE type = 'QueryStart' AND query LIKE '%${thingName}%' AND query NOT LIKE '%query_log%'`,
      format: "JSONEachRow",
    });
    const statements = await logged.json<{ query: string }>();
    await admin.close();

    assertSuccess(result);
    expect(statements).toHaveLength(1);
    expect(statements[0].query).toContain("device_experiment_ids");
  }, 15_000);

  describe("against a store on a clock", () => {
    const STORE_TIMEOUT = AppError.timeout("store timed out", "STORE_TIMEOUT");
    const CANCELLED = AppError.timeout("cancelled", "STORE_CANCELLED");
    const experimentId = faker.string.uuid();
    let deviceId: string;
    let sent: { sql: string; at: number }[];
    let cancelled: { sql: string; at: number }[];
    let startedAt: number;

    // Stands in for the store behind the client: a read whose request has given up is never sent,
    // and one running stops the moment its request gives up. Discovery claims one experiment.
    function storeAnswersAfter(answerMs: (sql: string) => number) {
      vi.spyOn(testApp.module.get(ServingStoreClientService), "query").mockImplementation(
        (sql, _settings, signal) => {
          if (signal?.aborted) {
            return Promise.resolve(failure(CANCELLED));
          }
          sent.push({ sql, at: Date.now() - startedAt });
          const isHung = answerMs(sql) >= 35_000;
          const rows = sql.includes("device_experiment_ids") ? [[experimentId]] : [];
          return new Promise((resolve) => {
            let isAnswered = false;
            const answer = setTimeout(
              () => {
                isAnswered = true;
                resolve(isHung ? failure(STORE_TIMEOUT) : success({ rows }));
              },
              Math.min(answerMs(sql), 35_000),
            );
            signal?.addEventListener("abort", () => {
              if (!isAnswered) {
                clearTimeout(answer);
                cancelled.push({ sql, at: Date.now() - startedAt });
                resolve(failure(CANCELLED));
              }
            });
          });
        },
      );
    }

    async function monitoringAt() {
      const answering = useCase.execute(deviceId, FROM, TO, "hour", userId, "store");
      let answeredAt = -1;
      void answering.then(() => {
        answeredAt = Date.now() - startedAt;
      });
      await vi.advanceTimersByTimeAsync(120_000);
      return { result: await answering, answeredAt };
    }

    beforeEach(async () => {
      const device = await testApp.createIotDevice({ createdBy: userId });
      deviceId = device.id;
      const found = await testApp.module.get(IotDeviceRepository).findById(device.id);
      vi.spyOn(testApp.module.get(IotDeviceRepository), "findById").mockResolvedValue(found);
      vi.spyOn(testApp.module.get(ExperimentRepository), "findReadableIds").mockResolvedValue(
        success([experimentId]),
      );
      vi.spyOn(Logger.prototype, "warn").mockImplementation(() => undefined);
      vi.useFakeTimers({
        now: new Date("2026-10-21T12:00:00Z"),
        toFake: ["Date", "setTimeout", "clearTimeout"],
      });
      startedAt = Date.now();
      sent = [];
      cancelled = [];
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it("reads the warehouse at five seconds when the device's experiments take six, and starts no section read", async () => {
      storeAnswersAfter((sql) => (sql.includes("device_experiment_ids") ? 6_000 : 20));
      const warehouse = vi.spyOn(databricksAdapter, "getDeviceThroughput");

      const { result, answeredAt } = await monitoringAt();

      assertSuccess(result);
      expect(answeredAt).toBe(5_000);
      expect(warehouse).toHaveBeenCalledOnce();
      expect(sent.map(({ sql }) => sql.includes("device_experiment_ids"))).toEqual([true]);
      expect(cancelled.map(({ at }) => at)).toEqual([5_000]);
    });

    it("sends nothing to the store once a held Postgres lookup returns after the warehouse answered", async () => {
      storeAnswersAfter(() => 20);
      let releaseLookup: () => void = () => undefined;
      vi.spyOn(testApp.module.get(ExperimentRepository), "findReadableIds")
        .mockReturnValueOnce(
          new Promise<Result<string[]>>((resolve) => {
            releaseLookup = () => resolve(success([experimentId]));
          }),
        )
        .mockResolvedValue(success([experimentId]));
      const query = vi.spyOn(testApp.module.get(ServingStoreClientService), "query");

      const { result, answeredAt } = await monitoringAt();
      releaseLookup();
      await vi.advanceTimersByTimeAsync(60_000);

      assertSuccess(result);
      expect(answeredAt).toBe(5_000);
      expect(sent.map(({ at }) => at)).toEqual([0]);
      // The abandoned request went on to ask for its sections' seven reads, and none was sent.
      expect(query).toHaveBeenCalledTimes(8);
    });

    it("returns a Postgres failure as soon as it lands, stopping a store read still running beside it", async () => {
      storeAnswersAfter((sql) => (sql.includes("avgOrNull(battery)") ? Infinity : 20));
      vi.spyOn(
        testApp.module.get(WorkbookVersionRepository),
        "findWorkbookRefsByIds",
      ).mockResolvedValue(
        failure(AppError.internal("Database operation failed", "REPOSITORY_ERROR")),
      );
      const warehouse = vi.spyOn(databricksAdapter, "getDeviceExperimentIds");

      const { result, answeredAt } = await monitoringAt();

      assertFailure(result);
      expect(result.error.code).toBe("REPOSITORY_ERROR");
      expect(answeredAt).toBe(40);
      expect(warehouse).not.toHaveBeenCalled();
      const battery = cancelled.find(({ sql }) => sql.includes("avgOrNull(battery)"));
      expect(battery?.at).toBe(40);
    });
  });
});
