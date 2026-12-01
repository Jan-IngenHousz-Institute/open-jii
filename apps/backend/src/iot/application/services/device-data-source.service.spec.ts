import { Logger } from "@nestjs/common";

import { FEATURE_FLAGS } from "@repo/analytics";

import { ServingStoreClientService } from "../../../common/modules/serving-store/services/client/client.service";
import { ServingStoreAdapter } from "../../../common/modules/serving-store/serving-store.adapter";
import { ErrorCodes } from "../../../common/utils/error-codes";
import {
  AppError,
  assertFailure,
  assertSuccess,
  failure,
  success,
} from "../../../common/utils/fp-utils";
import type { Result } from "../../../common/utils/fp-utils";
import { TestHarness } from "../../../test/test-harness";
import type { DeviceDataSource } from "../../core/models/device-data.model";
import { ANALYTICS_PORT } from "../../core/ports/analytics.port";
import type { AnalyticsPort } from "../../core/ports/analytics.port";
import { IOT_DATABRICKS_PORT } from "../../core/ports/databricks.port";
import type { DatabricksPort } from "../../core/ports/databricks.port";
import { IOT_SERVING_STORE_PORT } from "../../core/ports/serving-store.port";
import type { ServingStorePort } from "../../core/ports/serving-store.port";
import { DeviceDataSourceService } from "./device-data-source.service";

describe("DeviceDataSourceService", () => {
  const testApp = TestHarness.App;
  const user = { id: "u1", email: "ada@example.com" };
  let service: DeviceDataSourceService;
  let analyticsPort: AnalyticsPort;
  let servingStore: ServingStorePort;
  let databricksPort: DatabricksPort;

  beforeAll(async () => {
    await testApp.setup();
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    service = testApp.module.get(DeviceDataSourceService);
    analyticsPort = testApp.module.get(ANALYTICS_PORT);
    servingStore = testApp.module.get(IOT_SERVING_STORE_PORT);
    databricksPort = testApp.module.get(IOT_DATABRICKS_PORT);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    testApp.afterEach();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  it("chooses the store once its flag is on", async () => {
    vi.spyOn(servingStore, "isConfigured").mockReturnValue(true);
    const flag = vi.spyOn(analyticsPort, "isFeatureFlagEnabled").mockResolvedValue(true);

    const source = await service.sourceFor(user);

    expect(source).toBe("store");
    expect(flag).toHaveBeenCalledWith(FEATURE_FLAGS.STORE_EXPERIMENT_READS, user);
  });

  it("reads from the warehouse while the flag is off", async () => {
    vi.spyOn(servingStore, "isConfigured").mockReturnValue(true);
    vi.spyOn(analyticsPort, "isFeatureFlagEnabled").mockResolvedValue(false);

    expect(await service.sourceFor(user)).toBe("warehouse");
  });

  it("reads from the warehouse where there is no store, whatever the flag says", async () => {
    vi.spyOn(servingStore, "isConfigured").mockReturnValue(false);
    const flag = vi.spyOn(analyticsPort, "isFeatureFlagEnabled").mockResolvedValue(true);

    expect(await service.sourceFor(user)).toBe("warehouse");
    expect(flag).not.toHaveBeenCalled();
  });

  it("reads from the warehouse until both full reloads have passed, then from the store", async () => {
    vi.useFakeTimers({ now: new Date("2026-10-21T12:00:00Z"), toFake: ["Date"] });
    // A task of its own, so no answer another spec left in the shared app's store adapter decides.
    const task = new DeviceDataSourceService(
      analyticsPort,
      new ServingStoreAdapter(testApp.module.get(ServingStoreClientService)),
      databricksPort,
    );
    const event = {
      client_id: "dev-1",
      event_type: "connected",
      event_timestamp: "2026-10-19 10:00:00",
      session_identifier: "s1",
      disconnect_reason: null,
      _commit_version: 1,
      _commit_timestamp: "2026-10-21 09:00:00",
    };
    const passed = (tableName: string) =>
      testApp.store.insert({
        table: "completed_reloads",
        values: [{ table_name: tableName, version: 1 }],
        format: "JSONEachRow",
      });
    const sourceRead = () => task.readFrom("store", (source) => Promise.resolve(success(source)));
    await testApp.store.insert({ table: "device_events", values: [event], format: "JSONEachRow" });

    const fedOnly = await sourceRead();
    await passed("measurements");
    vi.setSystemTime(new Date("2026-10-21T12:01:01Z"));
    const oneReload = await sourceRead();
    await passed("device_events");
    const withinTheMinute = await sourceRead();
    vi.setSystemTime(new Date("2026-10-21T12:02:02Z"));
    const afterIt = await sourceRead();

    expect([fedOnly, oneReload, withinTheMinute, afterIt]).toEqual([
      success("warehouse"),
      success("warehouse"),
      success("warehouse"),
      success("store"),
    ]);
  });

  it("hands out each source's reads", () => {
    expect(service.readsFor("store")).toBe(servingStore);
    expect(service.readsFor("warehouse")).toBe(databricksPort);
  });

  describe("a request's reads", () => {
    let asked: DeviceDataSource[];

    const STORE_TIMEOUT = AppError.timeout("store timed out", "STORE_TIMEOUT");

    const failingOnTheStore =
      (error: AppError) =>
      (source: DeviceDataSource): Promise<Result<string>> => {
        asked.push(source);
        const isStore = source === "store";
        return Promise.resolve(isStore ? failure(error) : success("the warehouse's answer"));
      };

    beforeEach(() => {
      asked = [];
      vi.spyOn(servingStore, "hasDeviceEventsLoaded").mockResolvedValue(success(true));
    });

    it("are read again from the warehouse when the store fails them", async () => {
      const result = await service.readFrom("store", failingOnTheStore(STORE_TIMEOUT));

      expect(result).toEqual(success("the warehouse's answer"));
      expect(asked).toEqual(["store", "warehouse"]);
    });

    it("fail as they are when the failure is not the store's, without a warning", async () => {
      const warning = vi.spyOn(Logger.prototype, "warn").mockImplementation(() => undefined);
      const read = (source: DeviceDataSource): Promise<Result<string>> => {
        asked.push(source);
        return Promise.resolve(
          failure(AppError.internal("Database operation failed", "REPOSITORY_ERROR")),
        );
      };

      const result = await service.readFrom("store", read);

      assertFailure(result);
      expect(result.error.code).toBe("REPOSITORY_ERROR");
      expect(asked).toEqual(["store"]);
      expect(warning).not.toHaveBeenCalled();
    });

    it("are read once when the store answers", async () => {
      const read = (source: DeviceDataSource): Promise<Result<string>> => {
        asked.push(source);
        return Promise.resolve(success(`the ${source}'s answer`));
      };

      const result = await service.readFrom("store", read);

      expect(result).toEqual(success("the store's answer"));
      expect(asked).toEqual(["store"]);
    });

    it("fail as the warehouse fails them, without a second read", async () => {
      const read = (source: DeviceDataSource): Promise<Result<string>> => {
        asked.push(source);
        return Promise.resolve(failure(AppError.internal("warehouse down")));
      };

      const result = await service.readFrom("warehouse", read);

      assertFailure(result);
      expect(result.error.message).toBe("warehouse down");
      expect(asked).toEqual(["warehouse"]);
    });

    it("are read from the warehouse when the store cannot say whether its device events are loaded", async () => {
      vi.spyOn(servingStore, "hasDeviceEventsLoaded").mockResolvedValue(failure(STORE_TIMEOUT));

      const result = await service.readFrom("store", failingOnTheStore(STORE_TIMEOUT));

      expect(result).toEqual(success("the warehouse's answer"));
      expect(asked).toEqual(["warehouse"]);
    });

    it("log a failed readiness check as read again from the warehouse, and a store not yet loaded as nothing", async () => {
      const warning = vi.spyOn(Logger.prototype, "warn").mockImplementation(() => undefined);
      const refused = AppError.internal(
        "connect ECONNREFUSED",
        ErrorCodes.SERVING_STORE_QUERY_FAILED,
      );
      vi.spyOn(servingStore, "hasDeviceEventsLoaded")
        .mockResolvedValueOnce(failure(refused))
        .mockResolvedValueOnce(success(false));

      const whileRefused = await service.readFrom("store", failingOnTheStore(STORE_TIMEOUT));
      const whileNotLoaded = await service.readFrom("store", failingOnTheStore(STORE_TIMEOUT));

      expect([whileRefused, whileNotLoaded]).toEqual([
        success("the warehouse's answer"),
        success("the warehouse's answer"),
      ]);
      expect(asked).toEqual(["warehouse", "warehouse"]);
      // The line the store-read-latency runbook counts fallbacks by.
      expect(warning).toHaveBeenCalledTimes(1);
      expect(warning).toHaveBeenCalledWith({
        msg: "Store read failed; answering the device page from the warehouse",
        operation: "readFrom",
        errorCode: ErrorCodes.SERVING_STORE_QUERY_FAILED,
      });
    });

    it.each([
      { refusal: "one page's size", error: AppError.badRequest("", ErrorCodes.PAGE_TOO_LARGE) },
      { refusal: "a read for memory", error: AppError.internal("", "STORE_MEMORY_LIMIT") },
      { refusal: "a read", error: AppError.internal("", ErrorCodes.SERVING_STORE_QUERY_FAILED) },
    ])(
      "fall back alone when the store refuses $refusal, leaving the next request on the store",
      async ({ error }) => {
        await service.readFrom("store", failingOnTheStore(error));
        const next = await service.readFrom("store", failingOnTheStore(error));

        expect(next).toEqual(success("the warehouse's answer"));
        expect(asked).toEqual(["store", "warehouse", "store", "warehouse"]);
      },
    );
  });

  describe("against a store on a clock", () => {
    const STORE_TIMEOUT = AppError.timeout("store timed out", "STORE_TIMEOUT");
    const CANCELLED = AppError.timeout("cancelled", "STORE_CANCELLED");
    let task: DeviceDataSourceService;
    let client: ServingStoreClientService;
    let sent: string[];

    // Stands in for the store behind the client: a read whose request has given up is never sent,
    // and one running stops the moment its request gives up. A store that hangs fails a read at the
    // client's 35 s timeout.
    function storeAnswersAfter(answerMs: (sql: string) => number) {
      vi.spyOn(client, "query").mockImplementation((sql, _settings, signal) => {
        if (signal?.aborted) {
          return Promise.resolve(failure(CANCELLED));
        }
        sent.push(sql);
        const isHung = answerMs(sql) >= 35_000;
        const rows = sql.includes("device_events_reloaded") ? [[1]] : [];
        return new Promise((resolve) => {
          const answer = setTimeout(
            () => resolve(isHung ? failure(STORE_TIMEOUT) : success({ rows })),
            Math.min(answerMs(sql), 35_000),
          );
          signal?.addEventListener("abort", () => {
            clearTimeout(answer);
            resolve(failure(CANCELLED));
          });
        });
      });
    }

    async function request(thingName: string) {
      const startedAt = Date.now();
      const source = await task.sourceFor(user);
      const result = await task.readFrom(source, (readSource) =>
        task.readsFor(readSource).getDeviceLastActivity(thingName, []),
      );
      assertSuccess(result);
      return { waitedMs: Date.now() - startedAt, isFromStore: result.value.lastDataAt === null };
    }

    beforeEach(() => {
      vi.useFakeTimers({
        now: new Date("2026-10-21T12:00:00Z"),
        toFake: ["Date", "setTimeout", "clearTimeout"],
      });
      vi.spyOn(Logger.prototype, "warn").mockImplementation(() => undefined);
      vi.spyOn(analyticsPort, "isFeatureFlagEnabled").mockResolvedValue(true);
      vi.spyOn(databricksPort, "getDeviceLastActivity").mockResolvedValue(
        success({ lastDataAt: "the warehouse's" }),
      );
      client = testApp.module.get(ServingStoreClientService);
      task = new DeviceDataSourceService(
        analyticsPort,
        new ServingStoreAdapter(client),
        databricksPort,
      );
      sent = [];
    });

    it.each([
      { traffic: "every second", everyMs: 1_000 },
      { traffic: "every 10 seconds", everyMs: 10_000 },
      { traffic: "every minute", everyMs: 60_000 },
    ])(
      "gives each request arriving $traffic five seconds of a hung store, whatever the others met",
      async ({ everyMs }) => {
        storeAnswersAfter(() => Infinity);

        const requests: ReturnType<typeof request>[] = [];
        for (let elapsed = 0; elapsed < 600_000; elapsed += everyMs) {
          requests.push(request("dev-1"));
          await vi.advanceTimersByTimeAsync(everyMs);
        }
        await vi.advanceTimersByTimeAsync(5_000);
        const answers = await Promise.all(requests);

        expect(new Set(answers.map(({ waitedMs }) => waitedMs))).toEqual(new Set([5_000]));
        expect(answers.filter(({ isFromStore }) => isFromStore)).toEqual([]);
        // Every request asked the store for itself, so none was spared or held by another.
        expect(sent).toHaveLength(answers.length);
      },
    );

    it("answers a slow but healthy page from the warehouse at five seconds, leaving other users' pages on the store", async () => {
      storeAnswersAfter((sql) => (sql.includes("'dev-heavy'") ? 6_000 : 20));

      const heavyPages: ReturnType<typeof request>[] = [];
      const otherPages: ReturnType<typeof request>[] = [];
      for (let elapsed = 0; elapsed < 600_000; elapsed += 1_000) {
        if (elapsed % 60_000 === 0) {
          heavyPages.push(request("dev-heavy"));
        }
        otherPages.push(request(`dev-${elapsed}`));
        await vi.advanceTimersByTimeAsync(1_000);
      }
      await vi.advanceTimersByTimeAsync(5_000);
      const heavy = await Promise.all(heavyPages);
      const others = await Promise.all(otherPages);

      expect(others.filter(({ isFromStore }) => !isFromStore)).toEqual([]);
      expect(others).toHaveLength(600);
      expect(heavy).toEqual(Array(10).fill({ waitedMs: 5_000, isFromStore: false }));
    });

    it("starts the warehouse at five seconds when the readiness check took 4.9 of them", async () => {
      storeAnswersAfter((sql) => (sql.includes("device_events_reloaded") ? 4_900 : Infinity));

      const answering = request("dev-1");
      await vi.advanceTimersByTimeAsync(10_000);

      expect(await answering).toEqual({ waitedMs: 5_000, isFromStore: false });
      expect(sent).toHaveLength(2);
    });
  });
});
