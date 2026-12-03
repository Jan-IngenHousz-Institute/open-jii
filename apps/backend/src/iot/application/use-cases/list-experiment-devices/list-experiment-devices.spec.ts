import { Logger } from "@nestjs/common";

import { AuthorizationService } from "../../../../authorization/authorization.service";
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
import { ExperimentRepository } from "../../../../experiments/core/repositories/experiment.repository";
import { TestHarness } from "../../../../test/test-harness";
import type { DeviceDataSource } from "../../../core/models/device-data.model";
import type { ExperimentDeviceReportedDto } from "../../../core/models/experiment-device.model";
import type { DeviceReads } from "../../../core/ports/device-reads.port";
import { EXPERIMENT_DEVICE_CACHE } from "../../../core/ports/experiment-device-cache.port";
import type { ExperimentDeviceCache } from "../../../core/ports/experiment-device-cache.port";
import { IOT_SERVING_STORE_PORT } from "../../../core/ports/serving-store.port";
import type { ServingStorePort } from "../../../core/ports/serving-store.port";
import { ExperimentDeviceRepository } from "../../../core/repositories/experiment-device.repository";
import { IotDeviceRepository } from "../../../core/repositories/iot-device.repository";
import { ListExperimentDevicesUseCase } from "./list-experiment-devices";

const NOW = new Date("2026-09-03T12:00:00.000Z");

describe("ListExperimentDevicesUseCase", () => {
  const testApp = TestHarness.App;
  let useCase: ListExperimentDevicesUseCase;
  let repository: ExperimentDeviceRepository;
  let awsAdapter: AwsAdapter;
  let databricksAdapter: DatabricksAdapter;
  let servingStore: ServingStorePort;
  let userId: string;

  beforeAll(async () => {
    await testApp.setup();
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    userId = await testApp.createTestUser({ name: "Owner" });
    useCase = testApp.module.get(ListExperimentDevicesUseCase);
    repository = testApp.module.get(ExperimentDeviceRepository);
    awsAdapter = testApp.module.get(AwsAdapter);
    databricksAdapter = testApp.module.get(DatabricksAdapter);
    // Quiet warehouse and fleet index unless a test says otherwise.
    vi.spyOn(awsAdapter, "searchThingsConnectivity").mockResolvedValue(success(new Map()));
    vi.spyOn(databricksAdapter, "getExperimentPublishers").mockResolvedValue(success([]));
    vi.spyOn(databricksAdapter, "getDevicesLastActivity").mockResolvedValue(success(new Map()));
    vi.spyOn(databricksAdapter, "getExperimentDeviceStats").mockResolvedValue(success([]));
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

  it("returns not found for an unknown experiment", async () => {
    const result = await useCase.execute(
      "11111111-1111-4111-8111-111111111111",
      userId,
      "warehouse",
    );

    assertFailure(result);
    expect(result.error.statusCode).toBe(404);
  });

  it("lists bound devices with their binding for a member", async () => {
    const { experiment } = await testApp.createExperiment({ name: "E", userId });
    const device = await testApp.createIotDevice({
      createdBy: userId,
      name: "Field Gateway",
      status: "active",
    });
    await repository.addExperiments(device.id, [experiment.id], userId);

    const result = await useCase.execute(experiment.id, userId, "warehouse", NOW);

    assertSuccess(result);
    expect(result.value.devices).toHaveLength(1);
    expect(result.value.devices[0]).toMatchObject({
      device: {
        id: device.id,
        thingName: device.thingName,
        serialNumber: device.serialNumber,
        name: "Field Gateway",
        deviceType: device.deviceType,
        status: "active",
      },
      clientId: device.thingName,
      binding: { addedBy: userId },
      connectivity: null,
      lastDataAt: null,
      recentData: null,
      canView: true,
    });
    expect(result.value.window).toEqual({
      from: "2026-08-04T12:00:00.000Z",
      to: "2026-09-03T12:00:00.000Z",
    });
    expect(result.value.pipelineUnavailable).toBe(false);
  });

  it("reads stats and the bound devices' activity while the publisher lookup is still running", async () => {
    const { experiment } = await testApp.createExperiment({ name: "E", userId });
    const device = await testApp.createIotDevice({ createdBy: userId });
    await repository.addExperiments(device.id, [experiment.id], userId);

    let answerPublishers: () => void = () => undefined;
    vi.spyOn(databricksAdapter, "getExperimentPublishers").mockReturnValue(
      new Promise((resolve) => {
        answerPublishers = () => resolve(success([]));
      }),
    );
    const stats = vi.spyOn(databricksAdapter, "getExperimentDeviceStats");
    const activity = vi.spyOn(databricksAdapter, "getDevicesLastActivity");

    const pending = useCase.execute(experiment.id, userId, "warehouse", NOW);
    await vi.waitFor(() => expect(activity).toHaveBeenCalledWith([device.thingName]));
    expect(stats).toHaveBeenCalledWith(experiment.id, expect.any(Number));

    answerPublishers();
    const result = await pending;

    assertSuccess(result);
    expect(activity).toHaveBeenCalledTimes(1);
  });

  it("reuses experiment warehouse facts for paging and an off-page selection", async () => {
    const { experiment } = await testApp.createExperiment({ name: "E", userId });
    const publishers = vi.spyOn(databricksAdapter, "getExperimentPublishers").mockResolvedValue(
      success([
        { clientId: "first", count: 3, lastDataAt: "2026-09-02T00:00:00.000Z" },
        { clientId: "second", count: 2, lastDataAt: "2026-09-01T00:00:00.000Z" },
      ]),
    );
    const stats = vi.spyOn(databricksAdapter, "getExperimentDeviceStats");

    const first = await useCase.execute(experiment.id, userId, "warehouse", NOW, {
      page: 1,
      pageSize: 1,
    });
    const later = new Date(NOW.getTime() + 1000);
    const second = await useCase.execute(experiment.id, userId, "warehouse", later, {
      page: 2,
      pageSize: 1,
      selectedClientId: "first",
    });

    assertSuccess(first);
    assertSuccess(second);
    expect(first.value.devices.map(({ clientId }) => clientId)).toEqual(["first"]);
    expect(second.value.devices.map(({ clientId }) => clientId)).toEqual(["second"]);
    expect(second.value.pagination?.selected?.clientId).toBe("first");
    expect(second.value.window).toEqual(first.value.window);
    expect(publishers).toHaveBeenCalledTimes(1);
    expect(stats).toHaveBeenCalledTimes(1);

    const unpaged = await useCase.execute(experiment.id, userId, "warehouse", later);
    assertSuccess(unpaged);
    expect(unpaged.value.window.to).toBe(later.toISOString());
    expect(publishers).toHaveBeenCalledTimes(2);
  });

  it("retries the experiment warehouse lookups after a partial failure", async () => {
    const { experiment } = await testApp.createExperiment({ name: "E", userId });
    const publishers = vi.spyOn(databricksAdapter, "getExperimentPublishers");
    const stats = vi
      .spyOn(databricksAdapter, "getExperimentDeviceStats")
      .mockResolvedValueOnce(failure(AppError.internal("Warehouse unavailable")));

    const failed = await useCase.execute(experiment.id, userId, "warehouse", NOW, { page: 1 });
    const retried = await useCase.execute(experiment.id, userId, "warehouse", NOW, { page: 1 });

    assertSuccess(failed);
    assertSuccess(retried);
    expect(failed.value.pipelineUnavailable).toBe(true);
    expect(retried.value.pipelineUnavailable).toBe(false);
    expect(publishers).toHaveBeenCalledTimes(2);
    expect(stats).toHaveBeenCalledTimes(2);
  });

  it("joins fleet-index and warehouse facts onto a bound device", async () => {
    const { experiment } = await testApp.createExperiment({ name: "E", userId });
    const device = await testApp.createIotDevice({ createdBy: userId });
    await repository.addExperiments(device.id, [experiment.id], userId);

    vi.spyOn(awsAdapter, "searchThingsConnectivity").mockResolvedValue(
      success(
        new Map([
          [device.thingName, { thingName: device.thingName, connected: true, lastSeenAt: null }],
        ]),
      ),
    );
    vi.spyOn(databricksAdapter, "getDevicesLastActivity").mockResolvedValue(
      success(new Map([[device.thingName, "2026-09-03T10:00:00.000Z"]])),
    );
    const publishers = vi
      .spyOn(databricksAdapter, "getExperimentPublishers")
      .mockResolvedValue(
        success([
          { clientId: device.thingName, count: 42, lastDataAt: "2026-09-03T09:00:00.000Z" },
        ]),
      );

    const result = await useCase.execute(experiment.id, userId, "warehouse", NOW);

    assertSuccess(result);
    expect(result.value.devices[0]).toMatchObject({
      connectivity: { connected: true, lastSeenAt: null },
      lastDataAt: "2026-09-03T10:00:00.000Z",
      recentData: { measurementCount: 42, lastDataAt: "2026-09-03T09:00:00.000Z" },
    });
    expect(publishers).toHaveBeenCalledWith(
      experiment.id,
      "2026-08-04T12:00:00.000Z",
      "2026-09-03T12:00:00.000Z",
      expect.any(Number),
    );
  });

  it("adds a registered device that published without a binding, after the bound ones", async () => {
    const { experiment } = await testApp.createExperiment({ name: "E", userId });
    const bound = await testApp.createIotDevice({ createdBy: userId, name: "Bound" });
    await repository.addExperiments(bound.id, [experiment.id], userId);
    const stranger = await testApp.createTestUser({});
    const phone = await testApp.createIotDevice({ createdBy: stranger, name: "Phone" });

    vi.spyOn(databricksAdapter, "getExperimentPublishers").mockResolvedValue(
      success([
        { clientId: phone.thingName, count: 7, lastDataAt: "2026-09-02T00:00:00.000Z" },
        { clientId: bound.thingName, count: 1, lastDataAt: "2026-08-20T00:00:00.000Z" },
      ]),
    );

    const result = await useCase.execute(experiment.id, userId, "warehouse", NOW);

    assertSuccess(result);
    expect(result.value.devices.map((entry) => entry.device?.id)).toEqual([bound.id, phone.id]);
    expect(result.value.devices[1]).toMatchObject({
      binding: null,
      recentData: { measurementCount: 7 },
      // Someone else's private phone: listed with its facts, not openable.
      canView: false,
    });
  });

  it("keeps a publisher with no registry row as an unregistered entry", async () => {
    const { experiment } = await testApp.createExperiment({ name: "E", userId });
    vi.spyOn(databricksAdapter, "getExperimentPublishers").mockResolvedValue(
      success([{ clientId: "cognito-abc", count: 3, lastDataAt: "2026-09-01T00:00:00.000Z" }]),
    );

    const result = await useCase.execute(experiment.id, userId, "warehouse", NOW);

    assertSuccess(result);
    expect(result.value.devices).toEqual([
      {
        device: null,
        clientId: "cognito-abc",
        binding: null,
        connectivity: null,
        lastDataAt: null,
        recentData: { measurementCount: 3, lastDataAt: "2026-09-01T00:00:00.000Z" },
        reported: null,
        canView: false,
      },
    ]);
  });

  it("folds the gold device rows per client id: newest description wins, measurements sum", async () => {
    const { experiment } = await testApp.createExperiment({ name: "E", userId });
    const device = await testApp.createIotDevice({ createdBy: userId, status: "active" });
    await repository.addExperiments(device.id, [experiment.id], userId);
    // Same device, two firmware generations, as the gold table stores it.
    vi.spyOn(databricksAdapter, "getExperimentDeviceStats").mockResolvedValue(
      success([
        {
          clientId: device.thingName,
          deviceName: "old-name",
          firmware: "ambyte-1",
          version: "1.0.0",
          battery: 3.6,
          totalMeasurements: 40,
          lastReportedAt: "2026-08-01T00:00:00.000Z",
        },
        {
          clientId: device.thingName,
          deviceName: "shed-logger",
          firmware: "ambyte-2",
          version: "2.4.1",
          battery: 4.18,
          totalMeasurements: 2,
          lastReportedAt: "2026-09-02T00:00:00.000Z",
        },
      ]),
    );

    const result = await useCase.execute(experiment.id, userId, "warehouse", NOW);

    assertSuccess(result);
    expect(result.value.devices[0].reported).toEqual({
      deviceName: "shed-logger",
      firmware: "ambyte-2",
      version: "2.4.1",
      battery: 4.18,
      totalMeasurements: 42,
      lastReportedAt: "2026-09-02T00:00:00.000Z",
    });
  });

  // Spark processes a batch at one time, so two groups of one device can share it. In each case
  // the second group is the one shown.
  const tiedGroups: { tie: string; shown: string | null; hidden: string | null }[] = [
    { tie: "firmware 1.9 and 1.10", hidden: "1.9", shown: "1.10" },
    { tie: "firmware 1.04 and 1.4", hidden: "1.04", shown: "1.4" },
    { tie: "firmware 1.01 and 1.1", hidden: "1.01", shown: "1.1" },
    { tie: "no firmware and an empty one", hidden: null, shown: "" },
    { tie: "one firmware on two instruments", hidden: "2.0", shown: "2.0" },
  ];
  const eitherSource: DeviceDataSource[] = ["store", "warehouse"];

  it.each(eitherSource.flatMap((source) => tiedGroups.map((tied) => ({ source, ...tied }))))(
    "shows one group's firmware and battery from the $source in either row order for $tie",
    async ({ source, shown, hidden }) => {
      const { experiment, device } = await boundDevice();
      const group = {
        clientId: device.thingName,
        deviceName: "logger",
        version: "2",
        totalMeasurements: 1,
        lastReportedAt: "2026-09-02T00:00:00.000Z",
      };
      const hiddenGroup = { ...group, firmware: hidden, battery: 50 };
      const shownGroup = { ...group, firmware: shown, battery: 100 };
      const stats = vi.spyOn(
        source === "store" ? servingStore : databricksAdapter,
        "getExperimentDeviceStats",
      );

      const reported: (ExperimentDeviceReportedDto | null)[] = [];
      for (const rows of [
        [hiddenGroup, shownGroup],
        [shownGroup, hiddenGroup],
      ]) {
        stats.mockResolvedValue(success(rows));
        const result = await useCase.execute(experiment.id, userId, source, NOW);
        assertSuccess(result);
        reported.push(result.value.devices[0].reported);
      }

      const expected = { firmware: shown, battery: 100, totalMeasurements: 2 };
      expect(reported).toEqual([
        expect.objectContaining(expected),
        expect.objectContaining(expected),
      ]);
    },
  );

  it("flags the pipeline unavailable when only the device stats fail", async () => {
    const { experiment } = await testApp.createExperiment({ name: "E", userId });
    const device = await testApp.createIotDevice({ createdBy: userId, status: "active" });
    await repository.addExperiments(device.id, [experiment.id], userId);
    vi.spyOn(databricksAdapter, "getExperimentDeviceStats").mockResolvedValue(
      failure(AppError.internal("warehouse down")),
    );

    const result = await useCase.execute(experiment.id, userId, "warehouse", NOW);

    assertSuccess(result);
    // The roster still renders; only the reported facts go unknown.
    expect(result.value.devices).toHaveLength(1);
    expect(result.value.devices[0].reported).toBeNull();
    expect(result.value.pipelineUnavailable).toBe(true);
  });

  it("flags the pipeline unavailable and keeps the roster when the warehouse fails", async () => {
    const { experiment } = await testApp.createExperiment({ name: "E", userId });
    const device = await testApp.createIotDevice({ createdBy: userId });
    await repository.addExperiments(device.id, [experiment.id], userId);
    vi.spyOn(databricksAdapter, "getExperimentPublishers").mockResolvedValue(
      failure(AppError.internal("warehouse down")),
    );

    const result = await useCase.execute(experiment.id, userId, "warehouse", NOW);

    assertSuccess(result);
    expect(result.value.pipelineUnavailable).toBe(true);
    expect(result.value.devices).toHaveLength(1);
    expect(result.value.devices[0].recentData).toBeNull();
  });

  // The store counts a capture sent twice once, so its facts differ from the warehouse's.
  const STORE = { count: 5, lastDataAt: "2026-09-03T08:00:00.000Z" };
  const WAREHOUSE = { count: 7, lastDataAt: "2026-09-03T10:00:00.000Z" };

  function answerFacts(reads: DeviceReads, thingName: string, facts: typeof STORE) {
    return {
      publishers: vi
        .spyOn(reads, "getExperimentPublishers")
        .mockResolvedValue(success([{ clientId: thingName, ...facts }])),
      stats: vi.spyOn(reads, "getExperimentDeviceStats").mockResolvedValue(
        success([
          {
            clientId: thingName,
            deviceName: "logger",
            firmware: "fw-1",
            version: "1.0",
            battery: 80,
            totalMeasurements: facts.count,
            lastReportedAt: facts.lastDataAt,
          },
        ]),
      ),
      activity: vi
        .spyOn(reads, "getDevicesLastActivity")
        .mockResolvedValue(success(new Map([[thingName, facts.lastDataAt]]))),
    };
  }

  function factsOf(facts: typeof STORE) {
    return {
      lastDataAt: facts.lastDataAt,
      recentData: { measurementCount: facts.count, lastDataAt: facts.lastDataAt },
      reported: {
        deviceName: "logger",
        firmware: "fw-1",
        version: "1.0",
        battery: 80,
        totalMeasurements: facts.count,
        lastReportedAt: facts.lastDataAt,
      },
    };
  }

  async function boundDevice() {
    const { experiment } = await testApp.createExperiment({ name: "E", userId });
    const device = await testApp.createIotDevice({ createdBy: userId });
    await repository.addExperiments(device.id, [experiment.id], userId);
    return { experiment, device };
  }

  const facts: {
    name: string;
    read: "getExperimentPublishers" | "getExperimentDeviceStats" | "getDevicesLastActivity";
    field: "recentData" | "reported" | "lastDataAt";
  }[] = [
    { name: "the publishers", read: "getExperimentPublishers", field: "recentData" },
    { name: "the device stats", read: "getExperimentDeviceStats", field: "reported" },
    { name: "the last activity", read: "getDevicesLastActivity", field: "lastDataAt" },
  ];

  it("reads every fact from the store and none from the warehouse when the source is the store", async () => {
    const { experiment, device } = await boundDevice();
    const store = answerFacts(servingStore, device.thingName, STORE);
    const warehouse = answerFacts(databricksAdapter, device.thingName, WAREHOUSE);

    const result = await useCase.execute(experiment.id, userId, "store", NOW);

    assertSuccess(result);
    expect(result.value.devices[0]).toMatchObject(factsOf(STORE));
    expect(result.value.pipelineUnavailable).toBe(false);
    expect(store.publishers).toHaveBeenCalledOnce();
    expect(store.stats).toHaveBeenCalledOnce();
    expect(store.activity).toHaveBeenCalledOnce();
    expect(warehouse.publishers).not.toHaveBeenCalled();
    expect(warehouse.stats).not.toHaveBeenCalled();
    expect(warehouse.activity).not.toHaveBeenCalled();
  });

  // Unpaged, the bound devices' activity is read beside the facts rather than after them.
  const pagings: { paging: string; query: { page?: number } }[] = [
    { paging: "paged", query: { page: 1 } },
    { paging: "unpaged", query: {} },
  ];

  it.each(facts.flatMap((fact) => pagings.map((paging) => ({ ...fact, ...paging }))))(
    "reads the whole $paging tab again from the warehouse when the store fails to read $name",
    async ({ read, query }) => {
      const { experiment, device } = await boundDevice();
      answerFacts(servingStore, device.thingName, STORE);
      vi.spyOn(servingStore, read).mockResolvedValue(
        failure(AppError.timeout("store timed out", "STORE_TIMEOUT")),
      );
      const warehouse = answerFacts(databricksAdapter, device.thingName, WAREHOUSE);

      const result = await useCase.execute(experiment.id, userId, "store", NOW, query);

      assertSuccess(result);
      expect(result.value.devices[0]).toMatchObject(factsOf(WAREHOUSE));
      expect(result.value.pipelineUnavailable).toBe(false);
      expect(warehouse.publishers).toHaveBeenCalledOnce();
      expect(warehouse.stats).toHaveBeenCalledOnce();
      expect(warehouse.activity).toHaveBeenCalledOnce();
    },
  );

  it.each(facts)(
    "empties only $name when the warehouse fails to read it",
    async ({ read, field }) => {
      const { experiment, device } = await boundDevice();
      answerFacts(databricksAdapter, device.thingName, WAREHOUSE);
      vi.spyOn(databricksAdapter, read).mockResolvedValue(
        failure(AppError.internal("warehouse down")),
      );

      const result = await useCase.execute(experiment.id, userId, "warehouse", NOW);

      assertSuccess(result);
      expect(result.value.devices[0]).toMatchObject({ ...factsOf(WAREHOUSE), [field]: null });
      expect(result.value.pipelineUnavailable).toBe(true);
    },
  );

  it("caches a paged store load and a paged warehouse load of one experiment apart", async () => {
    const { experiment } = await testApp.createExperiment({ name: "E", userId });
    const store = answerFacts(servingStore, "publisher", STORE);
    const warehouse = answerFacts(databricksAdapter, "publisher", WAREHOUSE);
    const sources: DeviceDataSource[] = ["store", "warehouse", "store", "warehouse"];

    const counts: (number | undefined)[] = [];
    for (const source of sources) {
      const load = await useCase.execute(experiment.id, userId, source, NOW, { page: 1 });
      assertSuccess(load);
      counts.push(load.value.devices[0].recentData?.measurementCount);
    }

    expect(counts).toEqual([STORE.count, WAREHOUSE.count, STORE.count, WAREHOUSE.count]);
    expect(store.publishers).toHaveBeenCalledOnce();
    expect(warehouse.publishers).toHaveBeenCalledOnce();
  });

  it("runs one warehouse load for concurrent cold paged requests of one experiment", async () => {
    const { experiment } = await testApp.createExperiment({ name: "E", userId });
    const warehouse = answerFacts(databricksAdapter, "publisher", WAREHOUSE);
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    warehouse.publishers.mockImplementation(async () => {
      await held;
      return success([{ clientId: "publisher", ...WAREHOUSE }]);
    });
    const cache = vi.spyOn(
      testApp.module.get<ExperimentDeviceCache>(EXPERIMENT_DEVICE_CACHE),
      "getOrLoad",
    );
    const requests = 6;

    const loads = Array.from({ length: requests }, () =>
      useCase.execute(experiment.id, userId, "warehouse", NOW, { page: 1 }),
    );
    await vi.waitFor(() => expect(cache).toHaveBeenCalledTimes(requests));
    release();
    const results = await Promise.all(loads);

    for (const result of results) {
      assertSuccess(result);
      expect(result.value.devices[0].recentData?.measurementCount).toBe(WAREHOUSE.count);
    }
    expect(warehouse.publishers).toHaveBeenCalledOnce();
    expect(warehouse.stats).toHaveBeenCalledOnce();
  });

  it("reads the store again on the next page after a failed store load", async () => {
    const { experiment } = await testApp.createExperiment({ name: "E", userId });
    const store = answerFacts(servingStore, "publisher", STORE);
    store.publishers.mockResolvedValueOnce(
      failure(AppError.timeout("store timed out", "STORE_TIMEOUT")),
    );
    answerFacts(databricksAdapter, "publisher", WAREHOUSE);

    const failed = await useCase.execute(experiment.id, userId, "store", NOW, { page: 1 });
    const next = await useCase.execute(experiment.id, userId, "store", NOW, { page: 1 });

    assertSuccess(failed);
    assertSuccess(next);
    expect(failed.value.devices[0].recentData?.measurementCount).toBe(WAREHOUSE.count);
    expect(next.value.devices[0].recentData?.measurementCount).toBe(STORE.count);
    expect(store.publishers).toHaveBeenCalledTimes(2);
  });

  it("flags the pipeline unavailable when the store fails and then the warehouse does", async () => {
    const { experiment, device } = await boundDevice();
    answerFacts(servingStore, device.thingName, STORE);
    vi.spyOn(servingStore, "getExperimentPublishers").mockResolvedValue(
      failure(AppError.timeout("store timed out", "STORE_TIMEOUT")),
    );
    answerFacts(databricksAdapter, device.thingName, WAREHOUSE);
    vi.spyOn(databricksAdapter, "getExperimentPublishers").mockResolvedValue(
      failure(AppError.internal("warehouse down")),
    );

    const result = await useCase.execute(experiment.id, userId, "store", NOW);

    assertSuccess(result);
    expect(result.value.devices[0]).toMatchObject({ ...factsOf(WAREHOUSE), recentData: null });
    expect(result.value.pipelineUnavailable).toBe(true);
  });

  describe("against a store on a clock", () => {
    const CANCELLED = AppError.timeout("cancelled", "STORE_CANCELLED");
    let startedAt: number;

    // Every store read answers 2.5 s after it is sent, or fails the moment its request gives up.
    function storeAnswersAfter2500Ms() {
      vi.spyOn(testApp.module.get(ServingStoreClientService), "query").mockImplementation(
        (sql, _settings, signal) =>
          new Promise((resolve) => {
            const rows = sql.includes("AS last_data_at")
              ? [["publisher", STORE.count, "2026-09-03 08:00:00.000"]]
              : [];
            const answer = setTimeout(() => resolve(success({ rows })), 2_500);
            signal?.addEventListener("abort", () => {
              clearTimeout(answer);
              resolve(failure(CANCELLED));
            });
          }),
      );
    }

    // Postgres answers at once, so only the store's clock decides when a request answers.
    async function postgresAnswersAtOnce(experimentId: string) {
      const experiments = testApp.module.get(ExperimentRepository);
      const authorization = testApp.module.get(AuthorizationService);
      const access = await experiments.checkAccess(experimentId, userId);
      const decision = await authorization.can(userId, {
        resourceType: "experiment",
        resourceId: experimentId,
        action: "read",
      });
      vi.spyOn(experiments, "checkAccess").mockResolvedValue(access);
      vi.spyOn(authorization, "can").mockResolvedValue(decision);
      vi.spyOn(repository, "listByExperiment").mockResolvedValue(success([]));
      vi.spyOn(repository, "countByDevices").mockResolvedValue(success(new Map()));
      vi.spyOn(testApp.module.get(IotDeviceRepository), "findByThingNames").mockResolvedValue(
        success([]),
      );
    }

    function answered(request: ReturnType<ListExperimentDevicesUseCase["execute"]>) {
      return request.then((result) => ({ result, at: Date.now() - startedAt }));
    }

    beforeEach(() => {
      vi.spyOn(Logger.prototype, "warn").mockImplementation(() => undefined);
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it("answers a request that joins another's store load from its own store read", async () => {
      const { experiment } = await testApp.createExperiment({ name: "E", userId });
      await postgresAnswersAtOnce(experiment.id);
      answerFacts(databricksAdapter, "publisher", WAREHOUSE);
      storeAnswersAfter2500Ms();
      vi.spyOn(servingStore, "hasDeviceEventsLoaded").mockImplementationOnce(
        () => new Promise((resolve) => setTimeout(() => resolve(success(true)), 3_000)),
      );
      vi.useFakeTimers({ now: NOW, toFake: ["Date", "setTimeout", "clearTimeout"] });
      startedAt = Date.now();

      // The first request's store reads start at 3 s, and the second request arrives at 4 s.
      const first = answered(useCase.execute(experiment.id, userId, "store", NOW, { page: 1 }));
      await vi.advanceTimersByTimeAsync(4_000);
      const second = answered(useCase.execute(experiment.id, userId, "store", NOW, { page: 1 }));
      await vi.advanceTimersByTimeAsync(10_000);

      const [a, b] = await Promise.all([first, second]);
      assertSuccess(a.result);
      assertSuccess(b.result);
      expect(a.at).toBe(5_000);
      expect(a.result.value.devices[0].recentData?.measurementCount).toBe(WAREHOUSE.count);
      expect(b.at).toBe(6_500);
      expect(b.result.value.devices[0].recentData?.measurementCount).toBe(STORE.count);
    });
  });

  it("renders connectivity as unknown when the fleet index fails", async () => {
    const { experiment } = await testApp.createExperiment({ name: "E", userId });
    const device = await testApp.createIotDevice({ createdBy: userId });
    await repository.addExperiments(device.id, [experiment.id], userId);
    vi.spyOn(awsAdapter, "searchThingsConnectivity").mockResolvedValue(
      failure(AppError.internal("index building")),
    );

    const result = await useCase.execute(experiment.id, userId, "warehouse", NOW);

    assertSuccess(result);
    expect(result.value.devices[0].connectivity).toBeNull();
    expect(result.value.pipelineUnavailable).toBe(false);
  });

  it("allows an org-role reader who is not a member", async () => {
    const { experiment } = await testApp.createExperiment({ name: "E", userId });
    const device = await testApp.createIotDevice({ createdBy: userId });
    await repository.addExperiments(device.id, [experiment.id], userId);

    const orgReader = await testApp.createTestUser({});
    if (!experiment.organizationId) throw new Error("Experiment has no owning organization");
    await testApp.addOrganizationMember(experiment.organizationId, orgReader, "member");

    const result = await useCase.execute(experiment.id, orgReader, "warehouse", NOW);

    assertSuccess(result);
    expect(result.value.devices).toHaveLength(1);
    expect(result.value.devices[0].canView).toBe(true);
  });

  it("rejects the public-read tier", async () => {
    const { experiment } = await testApp.createExperiment({
      name: "Public",
      userId,
      visibility: "public",
    });
    const stranger = await testApp.createTestUser({});

    const result = await useCase.execute(experiment.id, stranger, "warehouse");

    assertFailure(result);
    expect(result.error.statusCode).toBe(403);
  });

  it("rejects a stranger on a private experiment", async () => {
    const { experiment } = await testApp.createExperiment({ name: "Private", userId });
    const stranger = await testApp.createTestUser({});

    const result = await useCase.execute(experiment.id, stranger, "warehouse");

    assertFailure(result);
    expect(result.error.statusCode).toBe(403);
  });

  it("fails when the binding counts cannot be read, rather than rendering every device as provisioned", async () => {
    const device = await testApp.createIotDevice({ createdBy: userId });
    const { experiment } = await testApp.createExperiment({ name: "Counts", userId });
    await repository.addExperiments(device.id, [experiment.id], userId);
    vi.spyOn(repository, "countByDevices").mockResolvedValueOnce(
      failure(AppError.internal("db down")),
    );

    assertFailure(await useCase.execute(experiment.id, userId, "warehouse"));
  });
});
