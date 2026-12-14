import { CACHE_MANAGER } from "@nestjs/cache-manager";
import type { Cache } from "cache-manager";

import { eq, experiments, organizations } from "@repo/database";

import { DatabricksAdapter } from "../../../../common/modules/databricks/databricks.adapter";
import { AppError, assertSuccess, failure, success } from "../../../../common/utils/fp-utils";
import { TestHarness } from "../../../../test/test-harness";
import { ANALYTICS_PORT } from "../../../core/ports/analytics.port";
import type { AnalyticsPort } from "../../../core/ports/analytics.port";
import { CACHE_PORT } from "../../../core/ports/cache.port";
import type { CachePort } from "../../../core/ports/cache.port";
import { METRICS_SERVING_STORE_PORT } from "../../../core/ports/serving-store.port";
import type { ServingStorePort } from "../../../core/ports/serving-store.port";
import { MetricsRepository } from "../../../core/repositories/metrics.repository";
import { GetPublicMetricsUseCase, publicMetricsCacheKey } from "./get-public-metrics";

const totals = {
  totalMeasurements: 1_000_000,
  totalVolumeBytes: 6_000_000,
  totalUploadedRows: 50,
  totalMacroExecutions: 200,
  devicesAllTime: 9,
  experimentsWithData: 5,
  firstMeasurementAt: "2024-01-01 00:00:00",
  lastMeasurementAt: "2026-08-28 10:00:00",
  computedAt: "2026-08-28 10:05:00",
};

const daily = [
  {
    date: "2026-08-25",
    measurements: 100,
    cumulativeMeasurements: 999_800,
    volumeBytes: 2_000_000,
  },
  { date: "2026-08-27", measurements: 80, cumulativeMeasurements: 999_880, volumeBytes: 1_600_000 },
  {
    date: "2026-08-28",
    measurements: 120,
    cumulativeMeasurements: 1_000_000,
    volumeBytes: 2_400_000,
  },
];

const windows = {
  measurements24h: 140,
  measurements30d: 4_812,
  experiments30d: 23,
  contributors30d: 31,
  devices30d: 12,
  lastMeasurementAt: "2026-08-28 10:00:00",
  computedAt: "2026-08-28 10:05:00",
};

const poolFacts = {
  sessionMedianMeasurements: 45,
  meanArrivalGapSeconds: 538.65,
  currentStreakDays: 2,
  deviceEnduranceDays: 94,
  simultaneityPeakDevices: 14,
  timezonesAllTime: 14,
  timezonesPeakDay: 9,
};

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 5));

describe("GetPublicMetricsUseCase", () => {
  const testApp = TestHarness.App;
  let adapter: DatabricksAdapter;
  let useCase: GetPublicMetricsUseCase;
  let totalsSpy: ReturnType<typeof vi.spyOn>;
  let experimentId: string;

  beforeAll(async () => {
    await testApp.setup();
  });

  beforeEach(async () => {
    vi.useFakeTimers({ now: new Date("2026-08-28T12:00:00Z"), toFake: ["Date"] });
    await testApp.beforeEach();

    // The snapshot keys are shared, so each test starts from a cold cache.
    const cache = testApp.module.get<CachePort>(CACHE_PORT);
    await cache.invalidate(publicMetricsCacheKey("warehouse"));
    await cache.invalidate(publicMetricsCacheKey("store"));

    adapter = testApp.module.get(DatabricksAdapter);
    useCase = testApp.module.get(GetPublicMetricsUseCase);

    const userId = await testApp.createTestUser({});
    const organizationId = await testApp.createOrganization();
    await testApp.addOrganizationMember(organizationId, userId, "member");
    const { experiment } = await testApp.createExperiment({
      name: "Public experiment",
      userId,
      organizationId,
      visibility: "public",
    });
    experimentId = experiment.id;

    const collaboratorId = await testApp.createTestUser({ email: "metrics-collab@example.com" });
    await testApp.addResourceGrant({
      resourceType: "experiment",
      resourceId: experimentId,
      granteeType: "user",
      granteeId: collaboratorId,
      role: "viewer",
      createdBy: userId,
    });

    totalsSpy = vi.spyOn(adapter, "getPublicPlatformTotals").mockResolvedValue(success(totals));
    vi.spyOn(adapter, "getPublicDailyActivity").mockResolvedValue(success(daily));
    vi.spyOn(adapter, "getPublicFamilyTotals").mockResolvedValue(
      success([{ family: "multispeq", measurements: 900 }]),
    );
    vi.spyOn(adapter, "getActivityWindows").mockResolvedValue(success(windows));
    vi.spyOn(adapter, "getHourlyActivity").mockResolvedValue(
      success([{ hourLocal: 12, measurements: 300 }]),
    );
    vi.spyOn(adapter, "getTopParameter").mockImplementation((category) =>
      Promise.resolve(
        category === "derived"
          ? success({
              label: "Photosystem II efficiency (Phi2)",
              name: "Phi2",
              observations: 4214,
              median: 0.62,
            })
          : success({
              label: "Relative humidity",
              name: "humidity",
              observations: 4797,
              median: 42.85,
            }),
      ),
    );
    vi.spyOn(adapter, "getPoolFacts").mockResolvedValue(success(poolFacts));
    vi.spyOn(adapter, "getContributorPairs").mockResolvedValue(
      success([{ experimentId, userId: "contributor-1" }]),
    );
  });

  afterEach(() => {
    vi.useRealTimers();
    testApp.afterEach();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  it("assembles the slot-shaped snapshot", async () => {
    const result = await useCase.execute();

    assertSuccess(result);
    expect(result.value.hero).toEqual({
      totalMeasurements: 1_000_000,
      totalVolumeBytes: 6_000_000,
      timezonesSpanned: 14,
    });
    expect(result.value.liveness).toEqual({
      lastMeasurementAt: "2026-08-28 10:00:00",
      measurements24h: 140,
    });
    expect(result.value.community?.measurements30d).toBe(4_812);
    expect(result.value.community?.institutions30d).toBe(1);
    // A logger publishes with no contributor, so the devices behind the volume
    // are stated alongside the people.
    expect(result.value.community?.devices30d).toBe(12);
    expect(result.value.derivedParameter?.name).toBe("Phi2");
    expect(result.value.sensorParameter?.name).toBe("humidity");
    expect(result.value.families).toHaveLength(1);
    expect(result.value.hourly).toHaveLength(1);
  });

  it("derives streak, pace, milestone, and size captions", async () => {
    const result = await useCase.execute();

    assertSuccess(result);
    const kinds = new Map(result.value.captions.map((caption) => [caption.kind, caption]));

    // 2026-08-25 is not adjacent to 08-27, so the streak is the last two days.
    expect(kinds.get("streak")).toEqual({ kind: "streak", days: 2 });
    // The measured gap between measurements, straight from the pipeline.
    expect(kinds.get("pace")).toEqual({ kind: "pace", secondsPerMeasurement: 538.65 });
    expect(kinds.get("milestone")).toEqual({
      kind: "milestone",
      ordinal: 1_000_000,
      date: "2026-08-28",
    });
    // 6 MB over the 300 measurements the daily window holds.
    expect(kinds.get("avgMeasurementSize")).toEqual({
      kind: "avgMeasurementSize",
      bytes: 20_000,
    });
    expect(kinds.get("endurance")).toEqual({ kind: "endurance", days: 94 });
    expect(kinds.get("openDatasets")).toEqual({ kind: "openDatasets", count: 1 });
    expect(kinds.get("sharedExperiments")).toEqual({ kind: "sharedExperiments", count: 1 });
  });

  it("omits the pace and streak when there is no interval or run to report", async () => {
    // Timestamps sharing a millisecond leave no measurable gap; a zero here
    // would publish "a measurement arrives every 0 seconds".
    vi.spyOn(adapter, "getPoolFacts").mockResolvedValue(
      success({ ...poolFacts, meanArrivalGapSeconds: 0, currentStreakDays: 0 }),
    );

    const result = await useCase.execute();

    assertSuccess(result);
    const kinds = result.value.captions.map((caption) => caption.kind);
    expect(kinds).not.toContain("pace");
    expect(kinds).not.toContain("streak");
  });

  /** The store holding the same figures but a total of 2,000,000, flagged by `isOn`. */
  function storeHolds(isOn: boolean) {
    const store = testApp.module.get<ServingStorePort>(METRICS_SERVING_STORE_PORT);
    vi.spyOn(store, "isConfigured").mockReturnValue(true);
    const reads = [
      vi
        .spyOn(store, "getPublicPlatformTotals")
        .mockResolvedValue(success({ ...totals, totalMeasurements: 2_000_000 })),
      vi.spyOn(store, "getPublicDailyActivity").mockResolvedValue(success(daily)),
      vi
        .spyOn(store, "getClientTotals")
        .mockResolvedValue(success([{ clientId: null, measurements: 900 }])),
      vi.spyOn(store, "getActivityWindows").mockResolvedValue(success(windows)),
      vi.spyOn(store, "getHourlyActivity").mockResolvedValue(success([])),
      vi.spyOn(store, "getTopParameter").mockResolvedValue(success(null)),
      vi.spyOn(store, "getPoolFacts").mockResolvedValue(success(poolFacts)),
      vi.spyOn(store, "getContributorPairs").mockResolvedValue(success([])),
    ];
    const flag = vi
      .spyOn(testApp.module.get<AnalyticsPort>(ANALYTICS_PORT), "isEnvironmentFeatureFlagEnabled")
      .mockResolvedValue(isOn);
    return { reads, flag };
  }

  it("reads the snapshot from the store without a warehouse round trip once its flag is on", async () => {
    storeHolds(true);
    const warehouseRead = vi.spyOn(adapter, "executeSqlQuery");

    const result = await useCase.execute();

    assertSuccess(result);
    expect(result.value.hero?.totalMeasurements).toBe(2_000_000);
    expect(result.value.families).toEqual([{ family: "unattributed", measurements: 900 }]);
    expect(totalsSpy).not.toHaveBeenCalled();
    expect(warehouseRead).not.toHaveBeenCalled();
  });

  it("names no contributor, experiment or client in the snapshot it reads from the store", async () => {
    storeHolds(true);
    const contributorId = await testApp.createTestUser({
      email: "metrics-contributor@example.com",
    });
    const thingName = "public-metrics-logger";
    await testApp.createIotDevice({ createdBy: contributorId, thingName, deviceType: "ambyte" });
    const store = testApp.module.get<ServingStorePort>(METRICS_SERVING_STORE_PORT);
    vi.spyOn(store, "getClientTotals").mockResolvedValue(
      success([{ clientId: thingName, measurements: 900 }]),
    );
    vi.spyOn(store, "getContributorPairs").mockResolvedValue(
      success([{ experimentId, userId: contributorId }]),
    );

    const result = await useCase.execute();

    assertSuccess(result);
    // Both were read: the pair counts an institution and the client a family.
    expect(result.value.community?.institutions30d).toBe(1);
    expect(result.value.families).toEqual([{ family: "ambyte", measurements: 900 }]);
    const response = JSON.stringify(result.value);
    for (const id of [contributorId, experimentId, thingName]) {
      expect(response).not.toContain(id);
    }
  });

  it("chooses the source once per load, so every read of it comes from one source", async () => {
    const { reads, flag } = storeHolds(false);
    flag.mockResolvedValueOnce(true);

    const result = await useCase.execute();

    assertSuccess(result);
    expect(flag).toHaveBeenCalledTimes(1);
    for (const read of reads) {
      expect(read).toHaveBeenCalled();
    }
    expect(totalsSpy).not.toHaveBeenCalled();
  });

  it("serves the flipped source on the next read and the warehouse again after a rollback", async () => {
    const { flag } = storeHolds(false);

    const before = await useCase.execute();
    flag.mockResolvedValue(true);
    const flipped = await useCase.execute();
    flag.mockResolvedValue(false);
    const rolledBack = await useCase.execute();

    assertSuccess(before);
    assertSuccess(flipped);
    assertSuccess(rolledBack);
    expect(before.value.hero?.totalMeasurements).toBe(1_000_000);
    expect(flipped.value.hero?.totalMeasurements).toBe(2_000_000);
    expect(rolledBack.value.hero?.totalMeasurements).toBe(1_000_000);
    expect(totalsSpy).toHaveBeenCalledTimes(1);
  });

  it("serves the cached snapshot without refetching", async () => {
    await useCase.execute();
    const result = await useCase.execute();

    assertSuccess(result);
    expect(totalsSpy).toHaveBeenCalledTimes(1);
  });

  it("keeps a warm snapshot through thousands of other keys read and written", async () => {
    await useCase.execute();
    const shared = testApp.module.get<Cache>(CACHE_MANAGER);
    for (let other = 0; other < 2_500; other++) {
      await shared.set(`experiment:${other}`, other);
    }
    for (let other = 0; other < 2_500; other++) {
      await shared.get(`experiment:${other}`);
    }

    const result = await useCase.execute();

    assertSuccess(result);
    expect(totalsSpy).toHaveBeenCalledTimes(1);
  });

  it("hides the community slot when contributor inputs are unavailable", async () => {
    vi.spyOn(adapter, "getContributorPairs").mockResolvedValue(
      failure(AppError.internal("warehouse down")),
    );

    const result = await useCase.execute();

    assertSuccess(result);
    expect(result.value.community).toBeNull();
    expect(result.value.liveness).not.toBeNull();
  });

  it("serves an empty snapshot without caching it when the core reads fail", async () => {
    const warehouseDown = failure(AppError.internal("warehouse down"));
    totalsSpy = vi.spyOn(adapter, "getPublicPlatformTotals").mockResolvedValue(warehouseDown);
    vi.spyOn(adapter, "getActivityWindows").mockResolvedValue(warehouseDown);
    vi.spyOn(adapter, "getPublicDailyActivity").mockResolvedValue(warehouseDown);

    const first = await useCase.execute();
    const second = await useCase.execute();

    assertSuccess(first);
    expect(first.value.hero).toBeNull();
    expect(first.value.liveness).toBeNull();
    expect(first.value.activity).toEqual([]);
    expect(first.value.captions).toEqual([]);

    // The empty snapshot was not cached: the second request retried.
    assertSuccess(second);
    expect(totalsSpy).toHaveBeenCalledTimes(2);
  });

  it("serves an empty snapshot without caching it before the store's first refresh", async () => {
    storeHolds(true);
    const store = testApp.module.get<ServingStorePort>(METRICS_SERVING_STORE_PORT);
    const storeTotals = vi.spyOn(store, "getPublicPlatformTotals").mockResolvedValue(success(null));
    vi.spyOn(store, "getActivityWindows").mockResolvedValue(success(null));
    vi.spyOn(store, "getPublicDailyActivity").mockResolvedValue(success([]));

    const first = await useCase.execute();
    const second = await useCase.execute();

    assertSuccess(first);
    expect(first.value.hero).toBeNull();
    expect(first.value.liveness).toBeNull();
    expect(first.value.activity).toEqual([]);

    // No figures yet is not a snapshot: the second request asked the store again.
    assertSuccess(second);
    expect(storeTotals).toHaveBeenCalledTimes(2);
  });

  it("caches the zeros a refreshed store holds for an empty platform", async () => {
    storeHolds(true);
    const store = testApp.module.get<ServingStorePort>(METRICS_SERVING_STORE_PORT);
    const storeTotals = vi
      .spyOn(store, "getPublicPlatformTotals")
      .mockResolvedValue(success({ ...totals, totalMeasurements: 0, totalVolumeBytes: 0 }));
    vi.spyOn(store, "getActivityWindows").mockResolvedValue(
      success({ ...windows, measurements24h: 0, lastMeasurementAt: null }),
    );
    vi.spyOn(store, "getPublicDailyActivity").mockResolvedValue(success([]));

    const first = await useCase.execute();
    const second = await useCase.execute();

    assertSuccess(first);
    expect(first.value.hero?.totalMeasurements).toBe(0);
    expect(first.value.liveness).toEqual({ lastMeasurementAt: null, measurements24h: 0 });
    assertSuccess(second);
    expect(storeTotals).toHaveBeenCalledTimes(1);
  });

  it("keeps serving a complete snapshot when a refresh loses one read", async () => {
    // Settled at once, so the refresh behind a reply finishes within a few milliseconds.
    const repository = testApp.module.get(MetricsRepository);
    vi.spyOn(repository, "getExperimentOrganizations").mockResolvedValue(success([]));
    vi.spyOn(repository, "countPublicExperiments").mockResolvedValue(success(0));
    vi.spyOn(repository, "countSharedExperiments").mockResolvedValue(success(0));
    await useCase.execute();

    // Past the hour a snapshot is fresh, so the next request refreshes it behind its reply.
    vi.setSystemTime(new Date("2026-08-28T13:30:00Z"));
    vi.spyOn(adapter, "getPoolFacts").mockResolvedValue(failure(AppError.internal("down")));
    await useCase.execute();
    await settle();

    const result = await useCase.execute();
    await settle();

    assertSuccess(result);
    expect(result.value.hero?.timezonesSpanned).toBe(14);
  });

  it("keeps a complete snapshot when a refresh's institution lookup fails", async () => {
    const repository = testApp.module.get(MetricsRepository);
    vi.spyOn(repository, "getExperimentOrganizations")
      .mockResolvedValueOnce(success([{ experimentId, organizationId: "org-1", rorId: null }]))
      .mockResolvedValue(failure(AppError.internal("database down")));
    vi.spyOn(repository, "countPublicExperiments").mockResolvedValue(success(1));
    const lastLookup = vi.spyOn(repository, "countSharedExperiments").mockResolvedValue(success(1));
    await useCase.execute();

    // Past the hour a snapshot is fresh, so the next request refreshes it behind its reply.
    vi.setSystemTime(new Date("2026-08-28T13:30:00Z"));
    await useCase.execute();
    await vi.waitFor(() => expect(lastLookup).toHaveBeenCalledTimes(2));
    await settle();

    const result = await useCase.execute();

    assertSuccess(result);
    expect(result.value.community?.institutions30d).toBe(1);
  });

  it("does not hold a cold fill whose institution lookup failed as complete", async () => {
    const repository = testApp.module.get(MetricsRepository);
    vi.spyOn(repository, "getExperimentOrganizations")
      .mockResolvedValueOnce(failure(AppError.internal("database down")))
      .mockResolvedValue(success([{ experimentId, organizationId: "org-1", rorId: null }]));
    vi.spyOn(repository, "countPublicExperiments").mockResolvedValue(success(1));
    const lastLookup = vi.spyOn(repository, "countSharedExperiments").mockResolvedValue(success(1));
    const cold = await useCase.execute();

    // Well within the hour a complete snapshot stays fresh, but a partial one has lapsed.
    vi.setSystemTime(new Date("2026-08-28T12:10:00Z"));
    await useCase.execute();
    await vi.waitFor(() => expect(lastLookup).toHaveBeenCalledTimes(2));
    await settle();

    const result = await useCase.execute();

    assertSuccess(cold);
    expect(cold.value.community).toBeNull();
    assertSuccess(result);
    expect(result.value.community?.institutions30d).toBe(1);
  });

  it("does not hold a cold fill as complete before every view has refreshed", async () => {
    storeHolds(true);
    const store = testApp.module.get<ServingStorePort>(METRICS_SERVING_STORE_PORT);
    // The totals view refreshes first, the windows and pool facts after it.
    vi.spyOn(store, "getActivityWindows")
      .mockResolvedValueOnce(success(null))
      .mockResolvedValue(success(windows));
    vi.spyOn(store, "getPoolFacts")
      .mockResolvedValueOnce(success(null))
      .mockResolvedValue(success(poolFacts));
    const repository = testApp.module.get(MetricsRepository);
    vi.spyOn(repository, "countPublicExperiments").mockResolvedValue(success(1));
    const lastLookup = vi.spyOn(repository, "countSharedExperiments").mockResolvedValue(success(1));
    const cold = await useCase.execute();

    vi.setSystemTime(new Date("2026-08-28T12:10:00Z"));
    await useCase.execute();
    await vi.waitFor(() => expect(lastLookup).toHaveBeenCalledTimes(2));
    await settle();

    const result = await useCase.execute();

    assertSuccess(cold);
    expect(cold.value.hero).toBeNull();
    expect(cold.value.liveness).toBeNull();
    assertSuccess(result);
    expect(result.value.hero?.totalMeasurements).toBe(2_000_000);
    expect(result.value.liveness).not.toBeNull();
  });

  it("hides the hero instead of inventing zeros when an input is missing", async () => {
    vi.spyOn(adapter, "getPoolFacts").mockResolvedValue(failure(AppError.internal("down")));

    const result = await useCase.execute();

    assertSuccess(result);
    expect(result.value.hero).toBeNull();
    expect(result.value.liveness).not.toBeNull();
  });

  it("emits no milestone below the first threshold", async () => {
    totalsSpy = vi
      .spyOn(adapter, "getPublicPlatformTotals")
      .mockResolvedValue(success({ ...totals, totalMeasurements: 500 }));

    const result = await useCase.execute();

    assertSuccess(result);
    const kinds = result.value.captions.map((caption) => caption.kind);
    expect(kinds).not.toContain("milestone");
  });

  it("hides the community slot when the institution lookup fails", async () => {
    const repository = testApp.module.get(MetricsRepository);
    vi.spyOn(repository, "getExperimentOrganizations").mockResolvedValue(
      failure(AppError.internal("database down")),
    );

    const result = await useCase.execute();

    assertSuccess(result);
    expect(result.value.community).toBeNull();
  });

  it("withholds the milestone when its crossing predates the fetched window", async () => {
    vi.spyOn(adapter, "getPublicDailyActivity").mockResolvedValue(
      success([
        {
          date: "2026-08-28",
          measurements: 120,
          cumulativeMeasurements: 1_500_000,
          volumeBytes: 2_400_000,
        },
      ]),
    );

    const result = await useCase.execute();

    assertSuccess(result);
    const kinds = result.value.captions.map((caption) => caption.kind);
    expect(kinds).not.toContain("milestone");
  });
  describe("institutions counted by ROR record", () => {
    async function activeExperimentIn(organizationId: string, rorId: string | null) {
      const userId = await testApp.createTestUser({});
      await testApp.addOrganizationMember(organizationId, userId, "member");
      await testApp.database
        .update(organizations)
        .set({ rorId })
        .where(eq(organizations.id, organizationId));
      const { experiment } = await testApp.createExperiment({
        name: `Experiment ${crypto.randomUUID()}`,
        userId,
        organizationId,
        visibility: "public",
      });
      return experiment.id;
    }

    async function institutionsFor(experimentIds: string[]) {
      vi.spyOn(adapter, "getContributorPairs").mockResolvedValue(
        success(experimentIds.map((id) => ({ experimentId: id, userId: "contributor-1" }))),
      );
      const result = await useCase.execute();
      assertSuccess(result);
      return result.value.community?.institutions30d;
    }

    it("counts two organizations linked to one record once", async () => {
      const first = await activeExperimentIn(await testApp.createOrganization(), "04qw24q55");
      const second = await activeExperimentIn(await testApp.createOrganization(), "04qw24q55");

      expect(await institutionsFor([first, second])).toBe(1);
    });

    it("counts a linked and an unlinked organization twice", async () => {
      const linked = await activeExperimentIn(await testApp.createOrganization(), "04qw24q55");
      const unlinked = await activeExperimentIn(await testApp.createOrganization(), null);

      expect(await institutionsFor([linked, unlinked])).toBe(2);
    });

    it("counts organizations as before when none is linked", async () => {
      const organizationId = await testApp.createOrganization();
      const first = await activeExperimentIn(organizationId, null);
      const second = await activeExperimentIn(organizationId, null);
      const other = await activeExperimentIn(await testApp.createOrganization(), null);

      expect(await institutionsFor([first, second, other])).toBe(2);
    });

    it("ignores an experiment with no organization, as before", async () => {
      const linked = await activeExperimentIn(await testApp.createOrganization(), "04qw24q55");
      const orphan = await activeExperimentIn(await testApp.createOrganization(), null);
      await testApp.database
        .update(experiments)
        .set({ organizationId: null })
        .where(eq(experiments.id, orphan));

      expect(await institutionsFor([linked, orphan])).toBe(1);
    });
  });
});
