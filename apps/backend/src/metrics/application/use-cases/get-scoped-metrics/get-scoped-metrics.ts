import { Inject, Injectable, Logger } from "@nestjs/common";

import type { FlagUser } from "@repo/analytics";
import type {
  MetricsScope,
  ScopedActivity,
  ScopedMetricsResponse,
} from "@repo/api/domains/metrics/metrics.schema";

import { AuthorizationService } from "../../../../authorization/authorization.service";
import { AppError, failure, success } from "../../../../common/utils/fp-utils";
import type { Result } from "../../../../common/utils/fp-utils";
import type { MetricsDataSource } from "../../../core/models/metrics-data.model";
import {
  CACHE_PORT,
  CachePort,
  EXPERIMENT_ACTIVITY_CACHE_PORT,
} from "../../../core/ports/cache.port";
import type {
  ActivityWindowsRow,
  ContributorPairRow,
  DevicePairRow,
  ScopedDailyRow,
} from "../../../core/ports/metrics-reads.port";
import { METRICS_SERVING_STORE_PORT } from "../../../core/ports/serving-store.port";
import type {
  ChangeMarkRow,
  ExperimentActivityRow,
  ServingStorePort,
} from "../../../core/ports/serving-store.port";
import { MetricsRepository } from "../../../core/repositories/metrics.repository";
import { MetricsDataSourceService } from "../../services/metrics-data-source.service";

const WINDOW_DAYS = 30;

// Two windows in one read: every figure is stated against the previous one.
const LOADED_DAYS = WINDOW_DAYS * 2;

// A count of a 42M-row experiment takes 0.9 to 3.0 s of a store's 2 threads, so one task starts at
// most two counts of one experiment a minute, failed ones included, however many overviews ask.
const RECOUNT_FLOOR_MS = 30_000;

// A delete moves no change mark, so figures this old are counted again when asked.
const RECOUNT_DUE_MS = 60_000;

// A hung store fails a read only at the client's 35 s timeout, so an overview gives the store this
// long for the mark, as a device page does.
const CHANGE_MARK_DEADLINE_MS = 5_000;

/**
 * One shared key per source: the inputs are scope-independent, so per-caller
 * keys would multiply identical platform-wide reads and accumulate without
 * bound in the in-memory store.
 */
export const scopedInputsCacheKey = (source: MetricsDataSource) => `scoped-inputs:${source}`;

/** By experiment alone: the figures' age and the store's change mark say when they have lapsed. */
export const experimentActivityCacheKey = (experimentId: string) =>
  `experiment-activity:${experimentId}`;

interface ScopedInputs {
  daily: ScopedDailyRow[];
  contributorPairs: ContributorPairRow[];
  /** Null when the device table cannot be read; every other figure survives it. */
  devicePairs: DevicePairRow[] | null;
  windows: ActivityWindowsRow;
}

interface ExperimentActivity extends ExperimentActivityRow {
  /** Read before the figures, so a row that arrives while they are counted moves it. */
  mark: ChangeMarkRow;
  windows: ActivityWindowsRow | null;
  countedAt: number;
}

/** The last figures counted, or none yet, and when a count was last tried, failed or not. */
interface HeldActivity {
  activity: ExperimentActivity | null;
  attemptedAt: number;
}

/**
 * Org- and user-scoped activity: per-experiment rows are joined
 * against Postgres ownership/grants here, aggregated to the requested scope,
 * and served with the platform baseline for comparison. The experiment- and
 * user-grain inputs never leave this use case unaggregated. An experiment whose
 * pages read the store for this user is counted from its own rows there, as
 * fresh as its Data tab.
 */
@Injectable()
export class GetScopedMetricsUseCase {
  private readonly logger = new Logger(GetScopedMetricsUseCase.name);

  constructor(
    private readonly dataSource: MetricsDataSourceService,
    @Inject(CACHE_PORT)
    private readonly cachePort: CachePort,
    @Inject(EXPERIMENT_ACTIVITY_CACHE_PORT)
    private readonly activityCache: CachePort,
    private readonly metricsRepository: MetricsRepository,
    private readonly authz: AuthorizationService,
    @Inject(METRICS_SERVING_STORE_PORT) private readonly store: ServingStorePort,
  ) {}

  async execute(
    scope: MetricsScope,
    user: FlagUser,
    organizationId?: string,
    experimentId?: string,
  ): Promise<Result<ScopedMetricsResponse>> {
    const scopeIds = await this.resolveScopeIds(scope, user.id, organizationId, experimentId);
    if (scopeIds.isFailure()) {
      return failure(scopeIds.error);
    }

    if (scope === "experiment" && experimentId !== undefined) {
      const pagesSource = await this.dataSource.sourceForUser(user);
      if (pagesSource === "store") {
        return success(await this.experimentMetricsFromStore(experimentId));
      }
    }

    const source = await this.dataSource.sourceFor();
    const inputs = await this.cachePort.tryCache(scopedInputsCacheKey(source), () =>
      this.loadInputs(source),
    );

    if (inputs === null) {
      // A lagging or absent source degrades to empty slots. Nothing is
      // cached, so the next request retries instead of pinning the outage.
      return success({ scope, scoped: null, baseline: null, computedAt: null, live: false });
    }

    return success({ ...this.aggregate(scope, new Set(scopeIds.value), inputs), live: false });
  }

  /** Refused before any cached figure is touched, so a revoked caller reads nothing. */
  private async resolveScopeIds(
    scope: MetricsScope,
    userId: string,
    organizationId: string | undefined,
    experimentId: string | undefined,
  ): Promise<Result<string[]>> {
    if (scope === "experiment") {
      if (experimentId === undefined) {
        return failure(AppError.badRequest("experimentId is required for experiment scope"));
      }

      const access = await this.authz.can(userId, {
        resourceType: "experiment",
        resourceId: experimentId,
        action: "read",
      });
      if (!access.allow) {
        return failure(
          access.reason === "not-found"
            ? AppError.notFound(`Experiment with ID ${experimentId} not found`)
            : AppError.forbidden("You do not have access to this experiment"),
        );
      }

      return success([experimentId]);
    }

    if (scope === "organization") {
      if (organizationId === undefined) {
        return failure(AppError.badRequest("organizationId is required for organization scope"));
      }

      const membership = await this.metricsRepository.isOrganizationMember(userId, organizationId);
      if (membership.isFailure()) {
        return membership;
      }
      if (!membership.value) {
        return failure(AppError.forbidden("Not a member of this organization"));
      }

      return this.metricsRepository.getOrganizationExperimentIds(organizationId);
    }

    return this.metricsRepository.getUserExperimentIds(userId);
  }

  private async loadInputs(source: MetricsDataSource): Promise<ScopedInputs | null> {
    const reads = this.dataSource.readsFor(source);
    const [scopedDaily, contributorPairs, devicePairs, windows] = await Promise.all([
      reads.getScopedDailyActivity(LOADED_DAYS),
      reads.getContributorPairs(),
      reads.getDevicePairs(),
      reads.getActivityWindows(),
    ]);

    if (
      scopedDaily.isFailure() ||
      contributorPairs.isFailure() ||
      windows.isFailure() ||
      windows.value === null
    ) {
      this.logger.warn({
        msg: "Metrics source unavailable for scoped metrics",
        operation: "loadInputs",
        source,
      });
      return null;
    }

    if (devicePairs.isFailure()) {
      this.logger.warn({
        msg: "Device table unavailable; scoped metrics omit the device count",
        operation: "loadInputs",
        source,
      });
    }

    return {
      daily: scopedDaily.value,
      contributorPairs: contributorPairs.value,
      devicePairs: devicePairs.isSuccess() ? devicePairs.value : null,
      windows: windows.value,
    };
  }

  private async experimentMetricsFromStore(experimentId: string): Promise<ScopedMetricsResponse> {
    const activity = await this.currentExperimentActivity(experimentId);
    if (activity === null) {
      return {
        scope: "experiment",
        scoped: null,
        baseline: null,
        computedAt: null,
        live: true,
      };
    }

    const { daily, contributors, devices, windows, readAt } = activity;
    return {
      scope: "experiment",
      scoped: this.activityOf(daily, new Set([experimentId]), contributors, devices),
      baseline: windows === null ? null : this.baselineOf(windows),
      // The store's own time orders it against another task's count, however long either waited.
      computedAt: readAt,
      live: true,
    };
  }

  /**
   * The held figures for half a minute after a count was tried; then until the store's change mark
   * moves, which it tells without counting, for a minute after they were counted; otherwise counted
   * again. A request that joins a count already running takes its figures.
   */
  private async currentExperimentActivity(
    experimentId: string,
  ): Promise<ExperimentActivity | null> {
    const key = experimentActivityCacheKey(experimentId);
    const held = await this.activityCache.tryCache(key, () =>
      this.countActivity(experimentId, null),
    );
    if (held === null) {
      return null;
    }

    const { activity, attemptedAt } = held;
    const isWithinFloor = Date.now() - attemptedAt < RECOUNT_FLOOR_MS;
    if (isWithinFloor) {
      return activity;
    }

    const isRecountDue = activity === null || Date.now() - activity.countedAt >= RECOUNT_DUE_MS;
    if (!isRecountDue) {
      const mark = await this.changeMark(experimentId, activity.mark.since);
      if (mark.isFailure()) {
        // What was counted last still stands while the store cannot say what arrived since.
        this.logger.warn({
          msg: "Store change mark unavailable; serving the experiment's last figures",
          operation: "currentExperimentActivity",
          experimentId,
        });
        return activity;
      }
      if (mark.value.revision === activity.mark.revision) {
        return activity;
      }

      // Another request may have counted while this one read the mark.
      const latest = await this.activityCache.tryCache(key, () =>
        this.countActivity(experimentId, activity),
      );
      const isCountedMeanwhile =
        latest !== null && Date.now() - latest.attemptedAt < RECOUNT_FLOOR_MS;
      if (isCountedMeanwhile) {
        return latest.activity;
      }
    }

    const recounted = await this.activityCache.refresh(key, () =>
      this.countActivity(experimentId, activity),
    );
    return recounted.activity;
  }

  /** A failed count, thrown or not, keeps the figures counted before, and still starts the floor. */
  private async countActivity(
    experimentId: string,
    previous: ExperimentActivity | null,
  ): Promise<HeldActivity> {
    const counted = await this.loadExperimentActivity(experimentId).catch((error: unknown) => {
      this.logger.warn({
        msg: "Experiment's count threw; serving its last figures",
        operation: "countActivity",
        experimentId,
        error,
      });
      return null;
    });
    return { activity: counted ?? previous, attemptedAt: Date.now() };
  }

  private async loadExperimentActivity(experimentId: string): Promise<ExperimentActivity | null> {
    const mark = await this.changeMark(experimentId, null);
    if (mark.isFailure()) {
      this.warnStoreUnavailable(experimentId);
      return null;
    }

    const [activity, windows] = await Promise.all([
      this.store.getExperimentActivity(experimentId, LOADED_DAYS),
      this.store.getActivityWindows(),
    ]);
    if (activity.isFailure()) {
      this.warnStoreUnavailable(experimentId);
      return null;
    }

    return {
      ...activity.value,
      mark: mark.value,
      // The platform's own figures stay hourly; the experiment's stand without them.
      windows: windows.isSuccess() ? windows.value : null,
      countedAt: Date.now(),
    };
  }

  /** The mark, or a failure once it passes its deadline, when the store's read is stopped. */
  private async changeMark(
    experimentId: string,
    since: string | null,
  ): Promise<Result<ChangeMarkRow>> {
    const deadline = new AbortController();
    const timer = setTimeout(() => deadline.abort(), CHANGE_MARK_DEADLINE_MS);
    const overdue = new Promise<Result<ChangeMarkRow>>((resolve) => {
      deadline.signal.addEventListener("abort", () => {
        resolve(
          failure(
            AppError.timeout(`The store did not answer within ${CHANGE_MARK_DEADLINE_MS} ms`),
          ),
        );
      });
    });
    try {
      return await Promise.race([
        this.store.readUntil(deadline.signal, () =>
          this.store.getExperimentChangeMark(experimentId, since),
        ),
        overdue,
      ]);
    } finally {
      clearTimeout(timer);
      deadline.abort();
    }
  }

  private warnStoreUnavailable(experimentId: string): void {
    this.logger.warn({
      msg: "Store unavailable for an experiment's metrics",
      operation: "loadExperimentActivity",
      experimentId,
    });
  }

  private aggregate(
    scope: MetricsScope,
    scopeIds: Set<string>,
    inputs: ScopedInputs,
  ): ScopedMetricsResponse {
    const contributors = new Set(
      inputs.contributorPairs
        .filter((pair) => scopeIds.has(pair.experimentId))
        .map((pair) => pair.userId),
    ).size;

    // A logger names no contributor, so people alone credit none of what it
    // recorded. Distinct publishers, resolvable to a registered device or not.
    const devicePairs = inputs.devicePairs;
    const devices =
      devicePairs === null
        ? null
        : new Set(
            devicePairs
              .filter((pair) => scopeIds.has(pair.experimentId))
              .map((pair) => pair.clientId),
          ).size;

    return {
      scope,
      scoped: this.activityOf(inputs.daily, scopeIds, contributors, devices),
      baseline: this.baselineOf(inputs.windows),
      computedAt: inputs.windows.computedAt,
    };
  }

  private baselineOf(windows: ActivityWindowsRow): NonNullable<ScopedMetricsResponse["baseline"]> {
    return {
      measurements30d: windows.measurements30d,
      activeExperiments30d: windows.experiments30d,
    };
  }

  private activityOf(
    daily: ScopedDailyRow[],
    scopeIds: Set<string>,
    contributors: number,
    devices: number | null,
  ): ScopedActivity {
    // Cached rows outlive midnight, so a date is matched against both windows
    // rather than treated as current by not being previous.
    const currentDates = new Set(this.windowDates());
    const previousDates = new Set(this.windowDates(1));

    const byDate = new Map<string, number>();
    const activeExperiments = new Set<string>();
    let previousMeasurements = 0;

    for (const row of daily) {
      if (!scopeIds.has(row.experimentId)) {
        continue;
      }

      if (previousDates.has(row.date)) {
        previousMeasurements += row.measurements;
        continue;
      }

      if (!currentDates.has(row.date)) {
        continue;
      }

      activeExperiments.add(row.experimentId);
      byDate.set(row.date, (byDate.get(row.date) ?? 0) + row.measurements);
    }

    // Silent days keep a zero, so the series is read by its shape.
    const activity = this.windowDates().map((date) => ({
      date,
      measurements: byDate.get(date) ?? 0,
    }));
    const activeDays = activity.filter((day) => day.measurements > 0);

    const peak = activeDays.reduce<{ date: string; measurements: number } | null>(
      (best, day) => (best === null || day.measurements > best.measurements ? day : best),
      null,
    );

    return {
      measurements30d: activity.reduce((sum, day) => sum + day.measurements, 0),
      activeExperiments30d: activeExperiments.size,
      contributors30d: contributors,
      devices30d: devices,
      activity,
      previousMeasurements,
      activeDays: activeDays.length,
      peak,
      lastActivityDate: activeDays.length > 0 ? activeDays[activeDays.length - 1].date : null,
    };
  }

  /** Day keys oldest first; offset 1 is the window immediately before the current one. */
  private windowDates(offset = 0): string[] {
    const dayMs = 24 * 60 * 60 * 1000;
    const end = Date.now() - offset * WINDOW_DAYS * dayMs;

    return Array.from({ length: WINDOW_DAYS }, (_, index) =>
      new Date(end - (WINDOW_DAYS - 1 - index) * dayMs).toISOString().slice(0, 10),
    );
  }
}
