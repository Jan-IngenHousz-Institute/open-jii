import { createCache } from "cache-manager";
import { randomUUID } from "crypto";
import { PostHog } from "posthog-node";
import type { MockInstance } from "vitest";

import { FEATURE_FLAGS } from "@repo/analytics";
import type { FlagUser } from "@repo/analytics";

import { AuthorizationService } from "../../../../authorization/authorization.service";
import { AnalyticsAdapter } from "../../../../common/modules/analytics/analytics.adapter";
import { AnalyticsConfigService } from "../../../../common/modules/analytics/services/config/config.service";
import { ErrorReporterService } from "../../../../common/modules/analytics/services/errors/error-reporter.service";
import { FlagsService } from "../../../../common/modules/analytics/services/flags/flags.service";
import { CacheAdapter } from "../../../../common/modules/cache/cache.adapter";
import { DatabricksAdapter } from "../../../../common/modules/databricks/databricks.adapter";
import {
  AppError,
  assertFailure,
  assertSuccess,
  failure,
  success,
} from "../../../../common/utils/fp-utils";
import { TestHarness } from "../../../../test/test-harness";
import { ANALYTICS_PORT } from "../../../core/ports/analytics.port";
import type { AnalyticsPort } from "../../../core/ports/analytics.port";
import { CACHE_PORT, EXPERIMENT_ACTIVITY_CACHE_PORT } from "../../../core/ports/cache.port";
import type { CachePort } from "../../../core/ports/cache.port";
import { METRICS_SERVING_STORE_PORT } from "../../../core/ports/serving-store.port";
import type { ServingStorePort } from "../../../core/ports/serving-store.port";
import { MetricsRepository } from "../../../core/repositories/metrics.repository";
import { MetricsDataSourceService } from "../../services/metrics-data-source.service";
import {
  experimentActivityCacheKey,
  GetScopedMetricsUseCase,
  scopedInputsCacheKey,
} from "./get-scoped-metrics";

// The window slides, so fixtures are anchored to today rather than to dates
// that would drift out of range.
const dayAt = (offset: number) =>
  new Date(Date.now() - offset * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

/** The flags service on posthog-node's own client, whose requests a test answers. */
class FlagsOnPostHog extends FlagsService {
  constructor(
    config: AnalyticsConfigService,
    private readonly postHog: PostHog,
  ) {
    super(config);
  }

  protected getPostHogClient() {
    return this.postHog;
  }
}

const windows = {
  measurements24h: 140,
  measurements30d: 4_000,
  experiments30d: 23,
  contributors30d: 31,
  devices30d: 12,
  lastMeasurementAt: "2026-08-28 10:00:00",
  computedAt: "2026-08-28 10:05:00",
};

describe("GetScopedMetricsUseCase", () => {
  const testApp = TestHarness.App;
  let useCase: GetScopedMetricsUseCase;
  let adapter: DatabricksAdapter;
  let user: FlagUser;
  let outsider: FlagUser;
  let organizationId: string;
  let orgExperimentId: string;

  /** A signed-in user as the flags see them. */
  async function signedInUser(): Promise<FlagUser> {
    const email = `${randomUUID()}@example.com`;
    return { id: await testApp.createTestUser({ email }), email };
  }

  beforeAll(async () => {
    await testApp.setup();
  });

  beforeEach(async () => {
    await testApp.beforeEach();

    adapter = testApp.module.get(DatabricksAdapter);
    useCase = testApp.module.get(GetScopedMetricsUseCase);

    user = await signedInUser();
    outsider = await signedInUser();
    organizationId = await testApp.createOrganization();
    await testApp.addOrganizationMember(organizationId, user.id, "member");

    const { experiment } = await testApp.createExperiment({
      name: "Org experiment",
      userId: user.id,
      organizationId,
    });
    orgExperimentId = experiment.id;

    await testApp.module.get<CachePort>(CACHE_PORT).invalidate(scopedInputsCacheKey("warehouse"));

    vi.spyOn(adapter, "getActivityWindows").mockResolvedValue(success(windows));
    vi.spyOn(adapter, "getScopedDailyActivity").mockResolvedValue(
      success([
        { date: dayAt(2), experimentId: orgExperimentId, measurements: 700 },
        { date: dayAt(1), experimentId: orgExperimentId, measurements: 300 },
        { date: dayAt(1), experimentId: "someone-elses-experiment", measurements: 999 },
        // The window before this one, which the response reports separately.
        { date: dayAt(40), experimentId: orgExperimentId, measurements: 250 },
      ]),
    );
    vi.spyOn(adapter, "getContributorPairs").mockResolvedValue(
      success([
        { experimentId: orgExperimentId, userId: "contributor-1" },
        { experimentId: orgExperimentId, userId: "contributor-2" },
        { experimentId: "someone-elses-experiment", userId: "contributor-3" },
      ]),
    );
    vi.spyOn(adapter, "getDevicePairs").mockResolvedValue(
      success([
        { experimentId: orgExperimentId, clientId: "logger-1" },
        { experimentId: orgExperimentId, clientId: "logger-2" },
        { experimentId: "someone-elses-experiment", clientId: "logger-3" },
      ]),
    );
  });

  afterEach(() => {
    testApp.afterEach();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  it("aggregates the organization's experiments against the platform baseline", async () => {
    const result = await useCase.execute("organization", user, organizationId);

    assertSuccess(result);
    expect(result.value.scoped?.measurements30d).toBe(1_000);
    expect(result.value.scoped?.activeExperiments30d).toBe(1);
    expect(result.value.scoped?.contributors30d).toBe(2);
    // Two loggers reported here; the third belongs to an experiment out of scope.
    expect(result.value.scoped?.devices30d).toBe(2);
    expect(result.value.scoped?.previousMeasurements).toBe(250);
    expect(result.value.scoped?.activeDays).toBe(2);
    expect(result.value.scoped?.peak).toEqual({ date: dayAt(2), measurements: 700 });
    expect(result.value.scoped?.lastActivityDate).toBe(dayAt(1));
    expect(result.value.baseline?.measurements30d).toBe(4_000);
  });

  it("draws the window dense so a silent day is a zero rather than a gap", async () => {
    const result = await useCase.execute("organization", user, organizationId);

    assertSuccess(result);
    expect(result.value.scoped?.activity).toHaveLength(30);
    expect(result.value.scoped?.activity.filter((day) => day.measurements > 0)).toEqual([
      { date: dayAt(2), measurements: 700 },
      { date: dayAt(1), measurements: 300 },
    ]);
  });

  it("keeps every other figure when only the device table is unavailable", async () => {
    vi.spyOn(adapter, "getDevicePairs").mockResolvedValue(
      failure(AppError.internal("table not found")),
    );

    const result = await useCase.execute("organization", user, organizationId);

    assertSuccess(result);
    // Unknown, not none: the band still states what it does know.
    expect(result.value.scoped?.devices30d).toBeNull();
    expect(result.value.scoped?.measurements30d).toBe(1_000);
    expect(result.value.scoped?.contributors30d).toBe(2);
  });

  it("degrades to empty slots, uncached, when a warehouse read fails", async () => {
    const pairsSpy = vi
      .spyOn(adapter, "getContributorPairs")
      .mockResolvedValue(failure(AppError.internal("warehouse down")));

    const first = await useCase.execute("mine", user);
    const second = await useCase.execute("mine", user);

    assertSuccess(first);
    expect(first.value.scoped).toBeNull();
    expect(first.value.baseline).toBeNull();

    // Nothing was cached, so the second request retried the warehouse.
    assertSuccess(second);
    expect(pairsSpy).toHaveBeenCalledTimes(2);
  });

  it("counts experiments the user joined through a grant in mine scope", async () => {
    const { experiment: joined } = await testApp.createExperiment({
      name: "Joined experiment",
      userId: outsider.id,
      organizationId,
    });
    await testApp.addResourceGrant({
      resourceType: "experiment",
      resourceId: joined.id,
      granteeType: "user",
      granteeId: user.id,
      role: "viewer",
      createdBy: outsider.id,
    });
    vi.spyOn(adapter, "getScopedDailyActivity").mockResolvedValue(
      success([
        { date: dayAt(1), experimentId: orgExperimentId, measurements: 300 },
        { date: dayAt(1), experimentId: joined.id, measurements: 42 },
      ]),
    );

    const result = await useCase.execute("mine", user);

    assertSuccess(result);
    expect(result.value.scoped?.measurements30d).toBe(342);
    expect(result.value.scoped?.activeExperiments30d).toBe(2);
  });

  it("propagates a failed membership lookup", async () => {
    const repository = testApp.module.get(MetricsRepository);
    vi.spyOn(repository, "isOrganizationMember").mockResolvedValue(
      failure(AppError.internal("database down")),
    );

    const result = await useCase.execute("organization", user, organizationId);

    assertFailure(result);
  });

  it("propagates a failed experiment-id lookup", async () => {
    const repository = testApp.module.get(MetricsRepository);
    vi.spyOn(repository, "getUserExperimentIds").mockResolvedValue(
      failure(AppError.internal("database down")),
    );

    const result = await useCase.execute("mine", user);

    assertFailure(result);
  });

  it("scopes to a single experiment the caller may read", async () => {
    const result = await useCase.execute("experiment", user, undefined, orgExperimentId);

    assertSuccess(result);
    expect(result.value.scoped?.measurements30d).toBe(1_000);
    expect(result.value.scoped?.activeExperiments30d).toBe(1);
    expect(result.value.scoped?.contributors30d).toBe(2);
  });

  it("denies experiment scope to a user without read access", async () => {
    const result = await useCase.execute("experiment", outsider, undefined, orgExperimentId);

    assertFailure(result);
    expect(result.error.code).toBe("FORBIDDEN");
  });

  it("requires an experimentId for experiment scope", async () => {
    const result = await useCase.execute("experiment", user);

    assertFailure(result);
    expect(result.error.code).toBe("BAD_REQUEST");
  });

  it("denies organization scope to non-members", async () => {
    const result = await useCase.execute("organization", outsider, organizationId);

    assertFailure(result);
    expect(result.error.code).toBe("FORBIDDEN");
  });

  it("requires an organizationId for organization scope", async () => {
    const result = await useCase.execute("organization", user);

    assertFailure(result);
  });

  it("scopes to the user's created experiments for mine", async () => {
    const result = await useCase.execute("mine", user);

    assertSuccess(result);
    expect(result.value.scoped?.measurements30d).toBe(1_000);
  });

  it("aggregates the store's rows alike once its flag is on, without a warehouse round trip or an id", async () => {
    const fromWarehouse = await useCase.execute("organization", user, organizationId);
    const [windowsRows, dailyRows, contributorRows, deviceRows] = await Promise.all([
      adapter.getActivityWindows(),
      adapter.getScopedDailyActivity(60),
      adapter.getContributorPairs(),
      adapter.getDevicePairs(),
    ]);
    vi.restoreAllMocks();

    const store = testApp.module.get<ServingStorePort>(METRICS_SERVING_STORE_PORT);
    vi.spyOn(store, "isConfigured").mockReturnValue(true);
    vi.spyOn(store, "getActivityWindows").mockResolvedValue(windowsRows);
    vi.spyOn(store, "getScopedDailyActivity").mockResolvedValue(dailyRows);
    vi.spyOn(store, "getContributorPairs").mockResolvedValue(contributorRows);
    vi.spyOn(store, "getDevicePairs").mockResolvedValue(deviceRows);
    vi.spyOn(
      testApp.module.get<AnalyticsPort>(ANALYTICS_PORT),
      "isEnvironmentFeatureFlagEnabled",
    ).mockResolvedValue(true);
    await testApp.module.get<CachePort>(CACHE_PORT).invalidate(scopedInputsCacheKey("store"));
    const warehouseRead = vi
      .spyOn(adapter, "executeSqlQuery")
      .mockResolvedValue(failure(AppError.internal("no warehouse here")));

    const fromStore = await useCase.execute("organization", user, organizationId);

    assertSuccess(fromWarehouse);
    assertSuccess(fromStore);
    expect(fromStore.value).toEqual(fromWarehouse.value);
    expect(fromStore.value.live).toBe(false);
    expect(warehouseRead).not.toHaveBeenCalled();
    const response = JSON.stringify(fromStore.value);
    for (const id of [orgExperimentId, "contributor-1", "logger-1"]) {
      expect(response).not.toContain(id);
    }
  });

  it("returns an empty mine scope for a user with no experiments", async () => {
    const result = await useCase.execute("mine", outsider);

    assertSuccess(result);
    expect(result.value.scoped?.measurements30d).toBe(0);
    expect(result.value.scoped?.activity.every((day) => day.measurements === 0)).toBe(true);
    expect(result.value.scoped?.activeDays).toBe(0);
    expect(result.value.scoped?.peak).toBeNull();
    expect(result.value.scoped?.lastActivityDate).toBeNull();
  });

  describe("for a user whose experiment pages read the store", () => {
    const mark = { since: "2026-12-01 09:00:00.000000", revision: "3:2026-12-01 09:05:00|0|0:0" };
    let userFlag: MockInstance<AnalyticsPort["isFeatureFlagEnabled"]>;
    let markRead: MockInstance<ServingStorePort["getExperimentChangeMark"]>;
    let count: MockInstance<ServingStorePort["getExperimentActivity"]>;
    const moved = { ...mark, revision: "4:2026-12-01 09:06:00|0|0:0" };

    /** Moves the clock on from the first count, which only the age of held figures reads. */
    function after(ms: number) {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(Date.now() + ms);
    }

    /** The store's count of the experiment: `yesterday` a day ago, 5 in the window before. */
    function countOf(experimentId: string, yesterday = 12, readAt = "2026-12-01T09:05:00.000000Z") {
      return success({
        daily: [
          { date: dayAt(1), experimentId, measurements: yesterday },
          { date: dayAt(40), experimentId, measurements: 5 },
        ],
        contributors: 3,
        devices: 4,
        readAt,
      });
    }

    beforeEach(async () => {
      const store = testApp.module.get<ServingStorePort>(METRICS_SERVING_STORE_PORT);
      const analytics = testApp.module.get<AnalyticsPort>(ANALYTICS_PORT);
      vi.spyOn(store, "isConfigured").mockReturnValue(true);
      // Per user: the platform-wide reads stay on the warehouse.
      vi.spyOn(analytics, "isEnvironmentFeatureFlagEnabled").mockResolvedValue(false);
      userFlag = vi.spyOn(analytics, "isFeatureFlagEnabled").mockResolvedValue(true);
      markRead = vi.spyOn(store, "getExperimentChangeMark").mockResolvedValue(success(mark));
      count = vi.spyOn(store, "getExperimentActivity").mockResolvedValue(countOf(orgExperimentId));
      vi.spyOn(store, "getActivityWindows").mockResolvedValue(success(windows));
      await testApp.module
        .get<CachePort>(EXPERIMENT_ACTIVITY_CACHE_PORT)
        .invalidate(experimentActivityCacheKey(orgExperimentId));
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it("counts the experiment from its rows in the store, without a warehouse round trip", async () => {
      const warehouseRead = vi
        .spyOn(adapter, "executeSqlQuery")
        .mockResolvedValue(failure(AppError.internal("no warehouse here")));
      const hourlyRead = vi.spyOn(adapter, "getScopedDailyActivity");

      const result = await useCase.execute("experiment", user, undefined, orgExperimentId);

      assertSuccess(result);
      expect(result.value.scoped).toMatchObject({
        measurements30d: 12,
        previousMeasurements: 5,
        activeExperiments30d: 1,
        contributors30d: 3,
        devices30d: 4,
        activeDays: 1,
        lastActivityDate: dayAt(1),
      });
      expect(result.value.scoped?.activity).toHaveLength(30);
      expect(result.value.baseline).toEqual({ measurements30d: 4_000, activeExperiments30d: 23 });
      expect(result.value.live).toBe(true);
      expect(userFlag).toHaveBeenCalledWith(FEATURE_FLAGS.STORE_EXPERIMENT_READS, user);
      expect(warehouseRead).not.toHaveBeenCalled();
      expect(hourlyRead).not.toHaveBeenCalled();
    });

    it("reads no new figures while no row has arrived since they were counted", async () => {
      await useCase.execute("experiment", user, undefined, orgExperimentId);
      after(45_000);

      const reloaded = await useCase.execute("experiment", user, undefined, orgExperimentId);

      assertSuccess(reloaded);
      expect(reloaded.value.scoped?.measurements30d).toBe(12);
      expect(count).toHaveBeenCalledTimes(1);
      expect(markRead).toHaveBeenLastCalledWith(orgExperimentId, mark.since);
    });

    it("serves the held figures for half a minute after a count, though a row arrived", async () => {
      await useCase.execute("experiment", user, undefined, orgExperimentId);
      markRead.mockResolvedValue(success(moved));
      after(29_000);

      const result = await useCase.execute("experiment", user, undefined, orgExperimentId);

      assertSuccess(result);
      expect(result.value.scoped?.measurements30d).toBe(12);
      expect(count).toHaveBeenCalledTimes(1);
    });

    it("counts again once a row has arrived and half a minute has passed", async () => {
      await useCase.execute("experiment", user, undefined, orgExperimentId);
      markRead.mockResolvedValue(success(moved));
      count.mockResolvedValue(countOf(orgExperimentId, 13));
      after(30_000);

      const result = await useCase.execute("experiment", user, undefined, orgExperimentId);

      assertSuccess(result);
      expect(result.value.scoped?.measurements30d).toBe(13);
    });

    it("counts again a minute after the last count though the mark held still, as a delete moves none", async () => {
      await useCase.execute("experiment", user, undefined, orgExperimentId);
      count.mockResolvedValue(countOf(orgExperimentId, 11));
      after(60_000);

      const result = await useCase.execute("experiment", user, undefined, orgExperimentId);

      assertSuccess(result);
      expect(result.value.scoped?.measurements30d).toBe(11);
    });

    it("gives a request that joins a count under way its figures, without counting again", async () => {
      await useCase.execute("experiment", user, undefined, orgExperimentId);
      markRead.mockResolvedValue(success(moved));
      let finish: () => void = () => undefined;
      count.mockReturnValue(
        new Promise((resolve) => {
          finish = () => resolve(countOf(orgExperimentId, 13));
        }),
      );
      const recounts = vi.spyOn(
        testApp.module.get<CachePort>(EXPERIMENT_ACTIVITY_CACHE_PORT),
        "refresh",
      );
      after(30_000);

      const counting = useCase.execute("experiment", user, undefined, orgExperimentId);
      const joining = useCase.execute("experiment", user, undefined, orgExperimentId);
      await vi.waitFor(() => expect(recounts).toHaveBeenCalledTimes(2));
      finish();
      const [first, joined] = await Promise.all([counting, joining]);

      assertSuccess(first);
      assertSuccess(joined);
      expect(joined.value).toEqual(first.value);
      expect(joined.value.scoped?.measurements30d).toBe(13);
      expect(count).toHaveBeenCalledTimes(2);
    });

    it("serves the last figures while the store cannot say what arrived since", async () => {
      await useCase.execute("experiment", user, undefined, orgExperimentId);
      markRead.mockResolvedValue(failure(AppError.internal("store down")));
      after(30_000);

      const result = await useCase.execute("experiment", user, undefined, orgExperimentId);

      assertSuccess(result);
      expect(result.value.scoped?.measurements30d).toBe(12);
    });

    describe("while the store does not answer its change mark", () => {
      let markReads: MockInstance<ServingStorePort["readUntil"]>;

      /** Whether the overview has answered, read after the timers a test advanced. */
      function answerOf(pending: Promise<unknown>): { isAnswered: boolean } {
        const flag = { isAnswered: false };
        void pending.then(() => {
          flag.isAnswered = true;
        });
        return flag;
      }

      beforeEach(() => {
        const store = testApp.module.get<ServingStorePort>(METRICS_SERVING_STORE_PORT);
        markReads = vi.spyOn(store, "readUntil");
      });

      it("degrades to empty slots after five seconds of the first count, stopping the store's read", async () => {
        markRead.mockReturnValue(new Promise(() => undefined));
        vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ["setTimeout", "clearTimeout"] });

        const pending = useCase.execute("experiment", user, undefined, orgExperimentId);
        const answer = answerOf(pending);
        await vi.waitFor(() => expect(markRead).toHaveBeenCalled());
        await vi.advanceTimersByTimeAsync(4_000);
        expect(answer.isAnswered).toBe(false);
        await vi.advanceTimersByTimeAsync(1_000);
        expect(answer.isAnswered).toBe(true);
        const result = await pending;

        assertSuccess(result);
        expect(result.value).toEqual({
          scope: "experiment",
          scoped: null,
          baseline: null,
          computedAt: null,
          live: true,
        });
        expect(markReads.mock.calls.map(([signal]) => signal.aborted)).toEqual([true]);
        expect(count).not.toHaveBeenCalled();
      });

      it("serves the last figures after five seconds of checking for an arrival, stopping the store's read", async () => {
        await useCase.execute("experiment", user, undefined, orgExperimentId);
        markRead.mockReturnValue(new Promise(() => undefined));
        vi.useFakeTimers({
          shouldAdvanceTime: true,
          toFake: ["Date", "setTimeout", "clearTimeout"],
        });
        vi.setSystemTime(Date.now() + 45_000);

        const pending = useCase.execute("experiment", user, undefined, orgExperimentId);
        const answer = answerOf(pending);
        await vi.waitFor(() => expect(markRead).toHaveBeenCalledTimes(2));
        await vi.advanceTimersByTimeAsync(4_000);
        expect(answer.isAnswered).toBe(false);
        await vi.advanceTimersByTimeAsync(1_000);
        expect(answer.isAnswered).toBe(true);
        const result = await pending;

        assertSuccess(result);
        expect(result.value.scoped?.measurements30d).toBe(12);
        expect(markReads.mock.calls.map(([signal]) => signal.aborted)).toEqual([true, true]);
        expect(count).toHaveBeenCalledTimes(1);
      });
    });

    it("serves the last figures when the count after an arrival fails", async () => {
      await useCase.execute("experiment", user, undefined, orgExperimentId);
      markRead.mockResolvedValue(success(moved));
      count.mockResolvedValue(failure(AppError.internal("store down")));
      after(30_000);

      const result = await useCase.execute("experiment", user, undefined, orgExperimentId);

      assertSuccess(result);
      expect(result.value.scoped?.measurements30d).toBe(12);
      expect(count).toHaveBeenCalledTimes(2);
    });

    it("waits for a first count that outlasts the platform figures' four-second wait", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ["setTimeout", "clearTimeout"] });
      let finish: () => void = () => undefined;
      count.mockReturnValue(
        new Promise((resolve) => {
          finish = () => resolve(countOf(orgExperimentId));
        }),
      );

      const answer = useCase.execute("experiment", user, undefined, orgExperimentId);
      await vi.waitFor(() => expect(count).toHaveBeenCalled());
      await vi.advanceTimersByTimeAsync(5_000);
      finish();
      const result = await answer;

      assertSuccess(result);
      expect(result.value.scoped?.measurements30d).toBe(12);
    });

    it("degrades to empty slots while the store cannot count, and counts again half a minute on", async () => {
      count.mockResolvedValue(failure(AppError.internal("store down")));

      const first = await useCase.execute("experiment", user, undefined, orgExperimentId);
      const second = await useCase.execute("experiment", user, undefined, orgExperimentId);
      expect(count).toHaveBeenCalledTimes(1);
      count.mockResolvedValue(countOf(orgExperimentId));
      after(30_000);
      const recovered = await useCase.execute("experiment", user, undefined, orgExperimentId);

      assertSuccess(first);
      expect(first.value).toEqual({
        scope: "experiment",
        scoped: null,
        baseline: null,
        computedAt: null,
        live: true,
      });
      assertSuccess(second);
      expect(second.value.scoped).toBeNull();
      assertSuccess(recovered);
      expect(recovered.value.scoped?.measurements30d).toBe(12);
    });

    it("starts no count within half a minute of one that failed, however many ask", async () => {
      await useCase.execute("experiment", user, undefined, orgExperimentId);
      markRead.mockResolvedValue(success(moved));
      count.mockResolvedValue(failure(AppError.internal("store down")));
      after(30_000);

      for (let ask = 0; ask < 20; ask++) {
        const result = await useCase.execute("experiment", user, undefined, orgExperimentId);
        assertSuccess(result);
        expect(result.value.scoped?.measurements30d).toBe(12);
      }
      expect(count).toHaveBeenCalledTimes(2);

      after(30_000);
      await useCase.execute("experiment", user, undefined, orgExperimentId);
      expect(count).toHaveBeenCalledTimes(3);
    });

    it("serves the last figures when a count throws, starting no count within half a minute however many ask", async () => {
      await useCase.execute("experiment", user, undefined, orgExperimentId);
      markRead.mockResolvedValue(success(moved));
      count.mockRejectedValue(new Error("socket hang up"));
      after(30_000);

      for (let ask = 0; ask < 20; ask++) {
        const result = await useCase.execute("experiment", user, undefined, orgExperimentId);
        assertSuccess(result);
        expect(result.value.scoped?.measurements30d).toBe(12);
      }

      expect(count).toHaveBeenCalledTimes(2);
    });

    it("counts at most twice a minute for forty overviews polling through a store outage, and shows the next count within a minute of its end", async () => {
      const start = Date.now();
      const at = (ms: number) => {
        vi.useFakeTimers({ toFake: ["Date"] });
        vi.setSystemTime(start + ms);
      };
      const outageEnds = 120_000;
      const countedAt: number[] = [];
      // Rows keep arriving, so the mark moves on every read.
      markRead.mockImplementation(() =>
        Promise.resolve(success({ ...mark, revision: String(Date.now()) })),
      );
      count.mockImplementation(() => {
        const ms = Date.now() - start;
        countedAt.push(ms);
        if (ms === 0) {
          return Promise.resolve(countOf(orgExperimentId));
        }
        if (ms < outageEnds) {
          return Promise.reject(new Error("socket hang up"));
        }
        return Promise.resolve(countOf(orgExperimentId, 13));
      });

      // Forty overviews each asking once a minute for five minutes, one every 1.5 s.
      const shown: { ms: number; measurements: number | undefined }[] = [];
      for (let ms = 0; ms < 5 * 60_000; ms += 1_500) {
        at(ms);
        const result = await useCase.execute("experiment", user, undefined, orgExperimentId);
        assertSuccess(result);
        shown.push({ ms, measurements: result.value.scoped?.measurements30d });
      }

      const countsInMinuteFrom = (from: number) =>
        countedAt.filter((ms) => ms >= from && ms < from + 60_000).length;
      expect(Math.max(...countedAt.map(countsInMinuteFrom))).toBeLessThanOrEqual(2);
      const duringOutage = shown.filter(({ ms }) => ms < outageEnds);
      expect(duringOutage.every(({ measurements }) => measurements === 12)).toBe(true);
      const aMinuteAfter = shown.filter(({ ms }) => ms >= outageEnds + 60_000);
      expect(aMinuteAfter.every(({ measurements }) => measurements === 13)).toBe(true);
    });

    it("stamps a count with the store's time as it read, so a task whose platform figures came back later does not pass its earlier count as newer", async () => {
      const store = testApp.module.get<ServingStorePort>(METRICS_SERVING_STORE_PORT);
      const taskA = useCase;
      const taskB = new GetScopedMetricsUseCase(
        testApp.module.get(MetricsDataSourceService),
        testApp.module.get<CachePort>(CACHE_PORT),
        new CacheAdapter(createCache(), { prefix: "task-b:", ttlMs: 60 * 60 * 1000 }),
        testApp.module.get(MetricsRepository),
        testApp.module.get(AuthorizationService),
        store,
      );
      const start = Date.now();
      const at = (ms: number) => {
        vi.useFakeTimers({ toFake: ["Date"] });
        vi.setSystemTime(start + ms);
      };
      let windowsArrive: () => void = () => undefined;
      vi.spyOn(store, "getActivityWindows").mockReturnValueOnce(
        new Promise((resolve) => {
          windowsArrive = () => resolve(success(windows));
        }),
      );
      let aIsCounting: () => void = () => undefined;
      const aCounts = new Promise<void>((resolve) => {
        aIsCounting = resolve;
      });
      count
        .mockImplementationOnce(() => {
          aIsCounting();
          return Promise.resolve(countOf(orgExperimentId, 10, "2026-12-01T12:00:01.000000Z"));
        })
        .mockResolvedValueOnce(countOf(orgExperimentId, 11, "2026-12-01T12:00:02.000000Z"));

      // Task A counts 10 at 0:01 and waits for the platform's figures until 0:34. A measurement
      // arrives, and task B counts 11 at 0:02.
      at(1_000);
      const countedByA = taskA.execute("experiment", user, undefined, orgExperimentId);
      await aCounts;
      at(2_000);
      const fromB = await taskB.execute("experiment", user, undefined, orgExperimentId);
      at(34_000);
      windowsArrive();
      await countedByA;
      // The next poll lands on A within its half minute and gets its held figures.
      at(35_000);
      const fromA = await taskA.execute("experiment", user, undefined, orgExperimentId);

      assertSuccess(fromA);
      assertSuccess(fromB);
      expect(count).toHaveBeenCalledTimes(2);
      expect([fromA.value.scoped?.measurements30d, fromA.value.computedAt]).toEqual([
        10,
        "2026-12-01T12:00:01.000000Z",
      ]);
      expect([fromB.value.scoped?.measurements30d, fromB.value.computedAt]).toEqual([
        11,
        "2026-12-01T12:00:02.000000Z",
      ]);
    });

    it("holds at most a thousand experiments' figures, dropping the least recently asked", async () => {
      const cache = testApp.module.get<CachePort>(EXPERIMENT_ACTIVITY_CACHE_PORT);
      const load = vi.fn((key: string) => Promise.resolve(key));
      const ask = (key: string) => cache.tryCache(key, () => load(key));

      await ask("first");
      await ask("kept");
      for (let other = 0; other < 998; other++) {
        await ask(`other-${other}`);
        if (other % 400 === 0) {
          await ask("kept");
        }
      }
      load.mockClear();
      await ask("kept");
      await ask("first");

      expect(load.mock.calls).toEqual([["first"]]);
    });

    it("keeps the experiment's figures when only the platform's hourly ones are missing", async () => {
      const store = testApp.module.get<ServingStorePort>(METRICS_SERVING_STORE_PORT);
      vi.spyOn(store, "getActivityWindows").mockResolvedValue(success(null));

      const result = await useCase.execute("experiment", user, undefined, orgExperimentId);

      assertSuccess(result);
      expect(result.value.scoped?.measurements30d).toBe(12);
      expect(result.value.baseline).toBeNull();
    });

    it("refuses an outsider before asking the flag or the store", async () => {
      const result = await useCase.execute("experiment", outsider, undefined, orgExperimentId);

      assertFailure(result);
      expect(result.error.code).toBe("FORBIDDEN");
      expect(userFlag).not.toHaveBeenCalled();
      expect(count).not.toHaveBeenCalled();
    });

    it("keeps organization and mine scopes on the hourly figures", async () => {
      const organization = await useCase.execute("organization", user, organizationId);
      const mine = await useCase.execute("mine", user);

      assertSuccess(organization);
      assertSuccess(mine);
      expect(organization.value.scoped?.measurements30d).toBe(1_000);
      expect(mine.value.scoped?.measurements30d).toBe(1_000);
      expect(count).not.toHaveBeenCalled();
    });
  });

  it("keeps an experiment on the hourly figures for a user whose pages read the warehouse", async () => {
    const store = testApp.module.get<ServingStorePort>(METRICS_SERVING_STORE_PORT);
    vi.spyOn(store, "isConfigured").mockReturnValue(true);
    vi.spyOn(
      testApp.module.get<AnalyticsPort>(ANALYTICS_PORT),
      "isFeatureFlagEnabled",
    ).mockResolvedValue(false);
    const storeCount = vi.spyOn(store, "getExperimentActivity");

    const result = await useCase.execute("experiment", user, undefined, orgExperimentId);

    assertSuccess(result);
    expect(result.value.scoped?.measurements30d).toBe(1_000);
    expect(result.value.computedAt).toBe(windows.computedAt);
    expect(result.value.live).toBe(false);
    expect(storeCount).not.toHaveBeenCalled();
  });

  it("says an experiment's hourly figures are not its live count though the store answered them, as on dev", async () => {
    const store = testApp.module.get<ServingStorePort>(METRICS_SERVING_STORE_PORT);
    const analytics = testApp.module.get<AnalyticsPort>(ANALYTICS_PORT);
    vi.spyOn(store, "isConfigured").mockReturnValue(true);
    vi.spyOn(analytics, "isEnvironmentFeatureFlagEnabled").mockResolvedValue(true);
    vi.spyOn(analytics, "isFeatureFlagEnabled").mockResolvedValue(false);
    vi.spyOn(store, "getActivityWindows").mockResolvedValue(success(windows));
    vi.spyOn(store, "getScopedDailyActivity").mockResolvedValue(
      success([{ date: dayAt(1), experimentId: orgExperimentId, measurements: 300 }]),
    );
    vi.spyOn(store, "getContributorPairs").mockResolvedValue(success([]));
    vi.spyOn(store, "getDevicePairs").mockResolvedValue(success([]));
    const liveCount = vi.spyOn(store, "getExperimentActivity");
    await testApp.module.get<CachePort>(CACHE_PORT).invalidate(scopedInputsCacheKey("store"));

    const result = await useCase.execute("experiment", user, undefined, orgExperimentId);

    assertSuccess(result);
    expect(result.value.scoped?.measurements30d).toBe(300);
    expect(result.value.live).toBe(false);
    expect(liveCount).not.toHaveBeenCalled();
  });

  describe("as PostHog answers the user's flag, read as the experiment pages read it", () => {
    const flagKey = FEATURE_FLAGS.STORE_EXPERIMENT_READS;
    const live = { live: true, measurements: 12 };
    const hourly = { live: false, measurements: 1_000 };
    let start = 0;
    // What PostHog's flags endpoint answers next; null refuses the connection.
    let answer: object | null = null;
    let postHog: PostHog | null = null;

    const flag = (enabled: boolean, extra: object = {}) => ({
      flags: { [flagKey]: { key: flagKey, enabled, variant: null, ...extra } },
    });

    /** The overview's reply this long after the first, as the hook's poll would get it. */
    async function pollAt(ms: number) {
      vi.setSystemTime(start + ms);
      const result = await useCase.execute("experiment", user, undefined, orgExperimentId);
      assertSuccess(result);
      return { live: result.value.live, measurements: result.value.scoped?.measurements30d };
    }

    beforeEach(() => {
      vi.useFakeTimers({ toFake: ["Date"] });
      start = Date.now();

      const store = testApp.module.get<ServingStorePort>(METRICS_SERVING_STORE_PORT);
      vi.spyOn(store, "isConfigured").mockReturnValue(true);
      vi.spyOn(
        testApp.module.get<AnalyticsPort>(ANALYTICS_PORT),
        "isEnvironmentFeatureFlagEnabled",
      ).mockResolvedValue(false);
      vi.spyOn(store, "getExperimentChangeMark").mockResolvedValue(
        success({ since: "2026-12-01 09:00:00.000000", revision: "1" }),
      );
      vi.spyOn(store, "getExperimentActivity").mockResolvedValue(
        success({
          daily: [{ date: dayAt(1), experimentId: orgExperimentId, measurements: 12 }],
          contributors: 3,
          devices: 4,
          readAt: "2026-12-01T09:05:00.000000Z",
        }),
      );
      vi.spyOn(store, "getActivityWindows").mockResolvedValue(success(windows));

      // posthog-node itself, with only its requests answered here.
      postHog = new PostHog("phc_test", {
        host: "https://posthog.test",
        fetch: () =>
          answer === null
            ? Promise.reject(new Error("connect ETIMEDOUT"))
            : Promise.resolve(Response.json(answer)),
        flushAt: 1,
        fetchRetryCount: 0,
        featureFlagsRequestMaxRetries: 0,
      });
      const analytics = new AnalyticsAdapter(
        new FlagsOnPostHog(testApp.module.get(AnalyticsConfigService), postHog),
        testApp.module.get(AuthorizationService),
        testApp.module.get(ErrorReporterService),
        testApp.module.get(AnalyticsConfigService),
      );
      // The module's adapter asks this one, so the flag read is the experiment pages' own.
      vi.spyOn(
        testApp.module.get<AnalyticsPort>(ANALYTICS_PORT),
        "isFeatureFlagEnabled",
      ).mockImplementation((key, flagUser) => analytics.isFeatureFlagEnabled(key, flagUser));
    });

    afterEach(async () => {
      await postHog?.shutdown(100);
      vi.useRealTimers();
    });

    it("keeps counting live while PostHog is unreachable and the user's answer is held, then shows the hourly figures until it answers", async () => {
      answer = flag(true);
      const opened = await pollAt(0);
      answer = null;
      const whileHeld = await pollAt(30_000);
      const onceLapsed = await pollAt(61_000);
      answer = flag(true);
      const onceAnswering = await pollAt(61_000 + 5 * 60_000);

      expect([opened, whileHeld, onceLapsed, onceAnswering]).toEqual([live, live, hourly, live]);
    });

    it("shows the hourly figures on a task holding no answer while PostHog is unreachable", async () => {
      answer = null;

      expect(await pollAt(0)).toEqual(hourly);
    });

    it("shows the hourly figures when PostHog's 200 could not evaluate the flag, and counts live at the next poll once it can", async () => {
      answer = { flags: {}, errorsWhileComputingFlags: true };
      const withoutTheFlag = await pollAt(0);
      answer = { ...flag(false, { failed: true }), errorsWhileComputingFlags: true };
      const withAFailedEntry = await pollAt(11_000);
      answer = flag(true);
      const evaluated = await pollAt(11_000 + 5 * 60_000);

      expect([withoutTheFlag, withAFailedEntry, evaluated]).toEqual([hourly, hourly, live]);
    });

    it("shows the hourly figures by the next poll once the flag is turned off", async () => {
      answer = flag(true);
      const opened = await pollAt(0);
      answer = flag(false);

      expect([opened, await pollAt(60_001)]).toEqual([live, hourly]);
    });

    it("shows the hourly figures by the next poll once the flag is removed", async () => {
      answer = flag(true);
      const opened = await pollAt(0);
      answer = { flags: {}, errorsWhileComputingFlags: false };

      expect([opened, await pollAt(60_001)]).toEqual([live, hourly]);
    });

    it("counts live at the next five-minute poll once the user is added to the rollout", async () => {
      answer = flag(false);
      const opened = await pollAt(0);
      answer = flag(true);

      expect([opened, await pollAt(5 * 60_000)]).toEqual([hourly, live]);
    });
  });
});
