import { CACHE_MANAGER } from "@nestjs/cache-manager";
import { createCache } from "cache-manager";
import type { Cache } from "cache-manager";
import { StatusCodes } from "http-status-codes";
import { z } from "zod";

import { FEATURE_FLAGS } from "@repo/analytics";
import { contract } from "@repo/api/contract";
import type {
  PublicMetricsResponse,
  ScopedMetricsResponse,
} from "@repo/api/domains/metrics/metrics.schema";

import { AuthorizationService } from "../../authorization/authorization.service";
import { AnalyticsAdapter } from "../../common/modules/analytics/analytics.adapter";
import { CacheAdapter } from "../../common/modules/cache/cache.adapter";
import { ServingStoreAdapter } from "../../common/modules/serving-store/serving-store.adapter";
import { assertSuccess } from "../../common/utils/fp-utils";
import type { MockAnalyticsAdapter } from "../../test/mocks/adapters/analytics.adapter.mock";
import { emptyStore } from "../../test/store-admin";
import { storeRefreshedViews } from "../../test/store-migrations";
import { TestHarness } from "../../test/test-harness";
import type { SuperTestResponse } from "../../test/test-harness";
import { MetricsDataSourceService } from "../application/services/metrics-data-source.service";
import { publicMetricsCacheKey } from "../application/use-cases/get-public-metrics/get-public-metrics";
import {
  experimentActivityCacheKey,
  GetScopedMetricsUseCase,
  scopedInputsCacheKey,
} from "../application/use-cases/get-scoped-metrics/get-scoped-metrics";
import { CACHE_PORT, EXPERIMENT_ACTIVITY_CACHE_PORT } from "../core/ports/cache.port";
import type { CachePort } from "../core/ports/cache.port";
import { MetricsRepository } from "../core/repositories/metrics.repository";

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;

const zPending = z.tuple([z.object({ pending: z.coerce.number() })]);
const zCount = z.tuple([z.object({ held: z.coerce.number() })]);

/** A time as the store takes it, in UTC. */
function storeTime(time: Date): string {
  return time.toISOString().replace("T", " ").replace("Z", "");
}

describe("The platform metrics, read from the serving store", () => {
  const testApp = TestHarness.App;
  let ada: string;
  let ben: string;
  let plots: string;
  let adasCapture: ReturnType<typeof measurement>;

  /** A measurement as the feed writes it, the metrics' windows counting back from now. */
  function measurement(experimentId: string, id: number, userId: string, hoursAgo: number) {
    const now = Date.now();
    return {
      experiment_id: experimentId,
      id,
      device_id: `d${id}`,
      client_id: `c${id}`,
      user_id: userId,
      timestamp: storeTime(new Date(now - hoursAgo * HOUR)),
      timezone: "UTC",
      hour_local: new Date(now - hoursAgo * HOUR).getUTCHours(),
      questions_data: {},
      annotations: [],
      data: '{"par":120}',
      _commit_version: 1,
      _commit_timestamp: storeTime(new Date(now)),
    };
  }

  /**
   * Recounts the metrics views over the rows seeded since, each after the views it reads. The
   * refresh each view runs when the migrations make it is waited out first, since it would miss
   * rows inserted while it runs.
   */
  async function refreshMetricsViews() {
    for (let attempt = 0; ; attempt++) {
      const result = await testApp.store.query({
        query:
          "SELECT countIf(last_success_time IS NULL) AS pending FROM system.view_refreshes WHERE database = 'store'",
        format: "JSONEachRow",
      });
      const [{ pending }] = zPending.parse(await result.json());
      if (pending === 0) {
        break;
      }
      if (attempt === 120) {
        throw new Error("The metrics views never finished their first refresh");
      }
      await new Promise((done) => setTimeout(done, 500));
    }

    for (const view of storeRefreshedViews()) {
      await testApp.store.command({ query: `SYSTEM REFRESH VIEW store.${view}` });
      await testApp.store.command({ query: `SYSTEM WAIT VIEW store.${view}` });
    }
  }

  /** How long the public snapshot stays fresh, once the load behind a request has stored it. */
  async function snapshotFreshFor(): Promise<number> {
    const cache = testApp.module.get<Cache>(CACHE_MANAGER);
    const key = `metrics:${publicMetricsCacheKey("store")}`;
    const held = await vi.waitFor(
      async () => {
        const envelope = await cache.get<{ freshUntil: number }>(key);
        if (envelope === undefined) {
          throw new Error("The public snapshot is not stored yet");
        }
        return envelope;
      },
      { timeout: 10_000 },
    );
    return held.freshUntil - Date.now();
  }

  beforeAll(async () => {
    await testApp.setup({ mock: { AnalyticsAdapter: true } });
    // The harness empties only what a spec wrote through it, and the platform-wide counts below
    // must not include rows another spec seeded on its own.
    await emptyStore(testApp.store);
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    const analytics: MockAnalyticsAdapter = testApp.module.get(AnalyticsAdapter);
    analytics.setFlag(FEATURE_FLAGS.STORE_EXPERIMENT_READS, true);
    const cache = testApp.module.get<CachePort>(CACHE_PORT);
    await cache.invalidate(publicMetricsCacheKey("store"));
    await cache.invalidate(scopedInputsCacheKey("store"));

    ada = await testApp.createTestUser({ name: "Ada Lovelace" });
    ben = await testApp.createTestUser({ name: "Ben Okri" });
    plots = (await testApp.createExperiment({ name: "Plots", userId: ada })).experiment.id;
    await testApp.addExperimentCollaborator(plots, ben);
    const leaves = (await testApp.createExperiment({ name: "Leaves", userId: ben })).experiment.id;

    // Two measurements in Ada's experiment, by both of them, and one in Ben's, two of the three
    // within the last day, all held by the store since yesterday.
    adasCapture = measurement(plots, 1, ada, 1);
    const heldSince = storeTime(new Date(Date.now() - 24 * HOUR));
    await testApp.store.insert({
      table: "measurements",
      values: [adasCapture, measurement(plots, 2, ben, 72), measurement(leaves, 3, ben, 2)].map(
        (row) => ({ ...row, arrived_at: heldSince }),
      ),
      format: "JSONEachRow",
    });
    await refreshMetricsViews();
  });

  afterEach(() => {
    vi.useRealTimers();
    testApp.afterEach();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  it("counts every experiment's measurements on the public page", async () => {
    const path = testApp.resolveOrpcPath(contract.metrics.getPublicMetrics);

    const response: SuperTestResponse<PublicMetricsResponse> = await testApp
      .get(path)
      .expect(StatusCodes.OK);

    expect(response.body.hero?.totalMeasurements).toBe(3);
    expect(response.body.liveness?.measurements24h).toBe(2);
    expect(response.body.community?.activeExperiments30d).toBe(2);
    expect(response.body.activity.reduce((sum, day) => sum + day.measurements, 0)).toBe(3);
  });

  it("holds the public snapshot for the hour once every view has refreshed, though no parameter qualified", async () => {
    const path = testApp.resolveOrpcPath(contract.metrics.getPublicMetrics);

    // The seeded measurements carry no readings, so the parameter view counts nothing.
    await testApp.get(path).expect(StatusCodes.OK);

    expect(await snapshotFreshFor()).toBeGreaterThan(30 * MINUTE);
  });

  it("asks for the public snapshot again within minutes while the parameter view has not refreshed", async () => {
    const path = testApp.resolveOrpcPath(contract.metrics.getPublicMetrics);
    // Holding no rows at all, as the view does before its first refresh.
    await testApp.store.command({ query: "SYSTEM STOP VIEW store.metrics_parameter_stats" });
    await testApp.store.command({ query: "TRUNCATE TABLE store.metrics_parameter_stats" });

    try {
      await testApp.get(path).expect(StatusCodes.OK);

      expect(await snapshotFreshFor()).toBeLessThanOrEqual(5 * MINUTE);
    } finally {
      await testApp.store.command({ query: "SYSTEM START VIEW store.metrics_parameter_stats" });
      await testApp.store.command({ query: "SYSTEM REFRESH VIEW store.metrics_parameter_stats" });
      await testApp.store.command({ query: "SYSTEM WAIT VIEW store.metrics_parameter_stats" });
    }
  });

  it("counts a member's experiment apart from the platform it is compared with", async () => {
    const path = testApp.resolveOrpcPath(contract.metrics.getScopedMetrics);

    const response: SuperTestResponse<ScopedMetricsResponse> = await testApp
      .get(path)
      .query({ scope: "experiment", experimentId: plots })
      .withAuth(ben)
      .expect(StatusCodes.OK);

    expect(response.body.scoped).toMatchObject({
      measurements30d: 2,
      activeExperiments30d: 1,
      contributors30d: 2,
    });
    expect(response.body.baseline).toEqual({ measurements30d: 3, activeExperiments30d: 2 });
  });

  it("counts an experiment from its rows as the hourly views do, a blank id naming nobody", async () => {
    // No-break space, byte order mark, em space, line and paragraph separators.
    const unicodeBlanks = ["\u00A0", "\uFEFF", "\u2003", "\u2028", "\u2029"];
    await testApp.store.insert({
      table: "measurements",
      values: [
        { ...measurement(plots, 5, " ", 3), client_id: "" },
        ...unicodeBlanks.map((id, index) => ({
          ...measurement(plots, 6 + index, id, 3),
          client_id: id,
        })),
      ],
      format: "JSONEachRow",
    });
    await refreshMetricsViews();
    const path = testApp.resolveOrpcPath(contract.metrics.getScopedMetrics);

    const counted: SuperTestResponse<ScopedMetricsResponse> = await testApp
      .get(path)
      .query({ scope: "experiment", experimentId: plots })
      .withAuth(ada)
      .expect(StatusCodes.OK);
    // Ada's own experiments are this one alone, which her scope reads from the hourly views.
    const hourly: SuperTestResponse<ScopedMetricsResponse> = await testApp
      .get(path)
      .query({ scope: "mine" })
      .withAuth(ada)
      .expect(StatusCodes.OK);

    expect(counted.body.scoped).toEqual(hourly.body.scoped);
    expect(counted.body.scoped).toMatchObject({
      measurements30d: 3 + unicodeBlanks.length,
      contributors30d: 2,
      devices30d: 2,
    });
  });

  /** The measurements an experiment's overview shows its member. */
  async function figures(member: string): Promise<number | undefined> {
    const response: SuperTestResponse<ScopedMetricsResponse> = await testApp
      .get(testApp.resolveOrpcPath(contract.metrics.getScopedMetrics))
      .query({ scope: "experiment", experimentId: plots })
      .withAuth(member)
      .expect(StatusCodes.OK);
    return response.body.scoped?.measurements30d;
  }

  /** The backend's clock, which only held figures' age reads, moved on from `from`. */
  function clockAt(from: number, ms: number) {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(from + ms);
  }

  it("counts a measurement in an experiment's figures once the store holds it, and a capture sent twice once", async () => {
    const opened = Date.now();
    const before = await figures(ben);

    // Neither reaches the hourly views, which are not refreshed again here.
    await testApp.store.insert({
      table: "measurements",
      values: [measurement(plots, 4, ben, 0.5)],
      format: "JSONEachRow",
    });
    await testApp.store.insert({
      table: "measurements",
      values: [adasCapture],
      format: "JSONEachRow",
    });
    clockAt(opened, 31_000);
    const after = await figures(ben);

    expect(before).toBe(2);
    expect(after).toBe(3);
  });

  it("reads no new figures for an experiment while no row has arrived", async () => {
    const opened = Date.now();
    const count = vi.spyOn(testApp.module.get(ServingStoreAdapter), "getExperimentActivity");

    await figures(ada);
    await figures(ben);
    clockAt(opened, 45_000);
    await figures(ada);

    expect(count).toHaveBeenCalledTimes(1);
  });

  it("follows a reload's delete within a minute, for every member and a task that held nothing", async () => {
    const opened = Date.now();
    const before = await figures(ada);

    // A reload sends again what the lakehouse holds, then deletes what it no longer does.
    await testApp.store.insert({
      table: "measurements",
      values: [{ ...adasCapture, _commit_version: 2 }],
      format: "JSONEachRow",
    });
    clockAt(opened, 31_000);
    const duringReload = await figures(ben);
    await testApp.store.command({
      query: `DELETE FROM store.measurements WHERE experiment_id = '${plots}' AND _commit_version < 2`,
    });
    clockAt(opened, 92_000);
    const afterReload = await figures(ada);
    const afterReloadBen = await figures(ben);
    await testApp.module
      .get<CachePort>(EXPERIMENT_ACTIVITY_CACHE_PORT)
      .invalidate(experimentActivityCacheKey(plots));
    const taskThatHeldNothing = await figures(ben);
    const result = await testApp.store.query({
      query: `SELECT count() AS held FROM store.measurements FINAL WHERE experiment_id = '${plots}'`,
      format: "JSONEachRow",
    });
    const [{ held }] = zCount.parse(await result.json());

    expect({ before, duringReload, afterReload, afterReloadBen, taskThatHeldNothing }).toEqual({
      before: 2,
      duringReload: 2,
      afterReload: held,
      afterReloadBen: held,
      taskThatHeldNothing: held,
    });
    expect(held).toBe(1);
  });

  it("orders two tasks' counts by the store's time as each read, though one waited for a socket first", async () => {
    const store = testApp.module.get(ServingStoreAdapter);
    const taskA = testApp.module.get(GetScopedMetricsUseCase);
    const taskB = new GetScopedMetricsUseCase(
      testApp.module.get(MetricsDataSourceService),
      testApp.module.get<CachePort>(CACHE_PORT),
      new CacheAdapter(createCache(), { prefix: "task-b:", ttlMs: HOUR }),
      testApp.module.get(MetricsRepository),
      testApp.module.get(AuthorizationService),
      store,
    );
    let aWaits: () => void = () => undefined;
    const aIsWaiting = new Promise<void>((resolve) => {
      aWaits = resolve;
    });
    let socketFrees: () => void = () => undefined;
    const socketFree = new Promise<void>((resolve) => {
      socketFrees = resolve;
    });
    // Once: the read it then makes, and B's, go to the store.
    vi.spyOn(store, "getExperimentActivity").mockImplementationOnce(async (experimentId, days) => {
      aWaits();
      await socketFree;
      return store.getExperimentActivity(experimentId, days);
    });
    const member = { id: ben, email: "" };

    // A asks first and waits for a socket; B reads the two rows held now; a third arrives before A
    // reads.
    const countedByA = taskA.execute("experiment", member, undefined, plots);
    await aIsWaiting;
    const fromB = await taskB.execute("experiment", member, undefined, plots);
    await testApp.store.insert({
      table: "measurements",
      values: [measurement(plots, 4, ben, 0.5)],
      format: "JSONEachRow",
    });
    socketFrees();
    const fromA = await countedByA;

    assertSuccess(fromA);
    assertSuccess(fromB);
    const [readByB, readByA] = [fromB.value.computedAt ?? "", fromA.value.computedAt ?? ""];
    expect([fromB.value.scoped?.measurements30d, fromA.value.scoped?.measurements30d]).toEqual([
      2, 3,
    ]);
    expect(readByA > readByB, `A read at ${readByA}, B at ${readByB}`).toBe(true);
  });

  it("refuses an experiment's figures to someone who is not a member", async () => {
    const stranger = await testApp.createTestUser({ name: "Cleo Stranger" });
    const path = testApp.resolveOrpcPath(contract.metrics.getScopedMetrics);

    await testApp
      .get(path)
      .query({ scope: "experiment", experimentId: plots })
      .withAuth(stranger)
      .expect(StatusCodes.FORBIDDEN);
  });
});
