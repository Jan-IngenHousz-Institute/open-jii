import { Inject, Injectable, Logger } from "@nestjs/common";

import type { ExperimentDevicesQuery } from "@repo/api/domains/experiment/devices/experiment-devices.schema";

import { AuthorizationService } from "../../../../authorization/authorization.service";
import { AppError, Result, failure, success } from "../../../../common/utils/fp-utils";
import { ExperimentRepository } from "../../../../experiments/core/repositories/experiment.repository";
import type { DeviceDataSource } from "../../../core/models/device-data.model";
import type {
  ExperimentDeviceDto,
  ExperimentDeviceEntryDto,
  ExperimentDeviceIdentityDto,
  ExperimentDeviceReportedDto,
  ExperimentDevicesOverviewDto,
} from "../../../core/models/experiment-device.model";
import { FirmwareVersion } from "../../../core/models/firmware-version.model";
import type { IotDeviceDto } from "../../../core/models/iot-device.model";
import { AWS_PORT } from "../../../core/ports/aws.port";
import type { AwsPort, ThingConnectivity } from "../../../core/ports/aws.port";
import type {
  ExperimentDeviceStatsRow,
  ExperimentPublisherRow,
} from "../../../core/ports/device-reads.port";
import { EXPERIMENT_DEVICE_CACHE } from "../../../core/ports/experiment-device-cache.port";
import type {
  ExperimentDeviceCache,
  ExperimentDeviceFacts,
} from "../../../core/ports/experiment-device-cache.port";
import { ExperimentDeviceRepository } from "../../../core/repositories/experiment-device.repository";
import { IotDeviceRepository } from "../../../core/repositories/iot-device.repository";
import { DeviceDataSourceService } from "../../services/device-data-source.service";
import { experimentDevicesPage } from "./experiment-devices-page";

/** "Currently sending" means inside this window. */
const OBSERVATION_WINDOW_MS = 30 * 86_400_000;

/** Distinct publishers one experiment plausibly has in a window; a ceiling, not a target. */
const PUBLISHER_LIMIT = 500;

/** The gold device table holds one row per firmware a device ran, so it needs more headroom. */
const DEVICE_STATS_LIMIT = 2000;

/**
 * The experiment's Devices tab in one read: the bound roster, every client id
 * observed publishing into the experiment in the window, live connectivity from
 * the fleet index and last-data from the source. On the warehouse its facts share
 * one health flag: a failure sets `pipelineUnavailable` and empties them, never
 * the roster. On the store a failed fact reads the whole tab again from the
 * warehouse, so one answer never mixes the two.
 */
@Injectable()
export class ListExperimentDevicesUseCase {
  private readonly logger = new Logger(ListExperimentDevicesUseCase.name);

  constructor(
    private readonly experimentRepository: ExperimentRepository,
    private readonly experimentDeviceRepository: ExperimentDeviceRepository,
    private readonly deviceRepository: IotDeviceRepository,
    private readonly authorizationService: AuthorizationService,
    @Inject(AWS_PORT)
    private readonly awsPort: AwsPort,
    private readonly dataSource: DeviceDataSourceService,
    @Inject(EXPERIMENT_DEVICE_CACHE)
    private readonly factsCache: ExperimentDeviceCache,
  ) {}

  async execute(
    experimentId: string,
    userId: string,
    source: DeviceDataSource,
    now: Date = new Date(),
    query: Omit<ExperimentDevicesQuery, "id"> = {},
  ): Promise<Result<ExperimentDevicesOverviewDto>> {
    this.logger.log({
      msg: "Listing experiment devices",
      operation: "listExperimentDevices",
      experimentId,
      userId,
      source,
    });

    const accessResult = await this.experimentRepository.checkAccess(experimentId, userId);
    if (accessResult.isFailure()) {
      return failure(accessResult.error);
    }
    if (!accessResult.value.experiment) {
      return failure(AppError.notFound(`Experiment with ID ${experimentId} not found`));
    }

    // Devices are operational infrastructure, not published results:
    // org-role and grant readers see them, the public-read tier (anyone,
    // on a public experiment) does not.
    const decision = await this.authorizationService.can(userId, {
      resourceType: "experiment",
      resourceId: experimentId,
      action: "read",
    });
    if (!decision.allow || decision.reason === "public") {
      return failure(
        AppError.forbidden("Only experiment collaborators or managers can view its devices"),
      );
    }

    return this.dataSource.readFrom(source, (readSource) =>
      this.overview(experimentId, userId, now, query, readSource),
    );
  }

  private async overview(
    experimentId: string,
    userId: string,
    now: Date,
    query: Omit<ExperimentDevicesQuery, "id">,
    source: DeviceDataSource,
  ): Promise<Result<ExperimentDevicesOverviewDto>> {
    const bindingsResult = await this.experimentDeviceRepository.listByExperiment(experimentId);
    if (bindingsResult.isFailure()) {
      return failure(bindingsResult.error);
    }
    const bindings = bindingsResult.value;
    const boundThings = new Set(bindings.map((binding) => binding.device.thingName));

    // Unpaged callers can start bound-device activity while publisher discovery runs.
    // Paged callers fetch activity once they know which rows to return. Only the store counts
    // a capture sent twice once, so each source caches its own facts. Only a warehouse load
    // runs without a store deadline, so only it may be shared.
    const loadFacts = () => this.lookupFacts(experimentId, now, source);
    const isWarehouseLoad = source === "warehouse";
    const [factsResult, boundActivityResult] = await Promise.all([
      query.page === undefined
        ? loadFacts()
        : this.factsCache.getOrLoad(`${source}:${experimentId}`, loadFacts, isWarehouseLoad),
      query.page === undefined
        ? this.lookupActivity([...boundThings], source)
        : success(new Map<string, string | null>()),
    ]);
    if (factsResult.isFailure()) {
      return failure(factsResult.error);
    }
    if (boundActivityResult.isFailure()) {
      return failure(boundActivityResult.error);
    }
    const { publishers, stats, window } = factsResult.value;
    const boundActivity = boundActivityResult.value;

    const observed = new Map<string, ExperimentPublisherRow>();
    for (const row of publishers ?? []) {
      if (row.clientId !== null) {
        observed.set(row.clientId, row);
      }
    }

    // Publishers with no binding still need a registry identity to render.
    const unboundClientIds = [...observed.keys()].filter((clientId) => !boundThings.has(clientId));
    const unboundDevicesResult = await this.deviceRepository.findByThingNames(unboundClientIds);
    if (unboundDevicesResult.isFailure()) {
      return failure(unboundDevicesResult.error);
    }
    const unboundDevices = unboundDevicesResult.value;

    const thingNames = [...boundThings, ...unboundDevices.map((device) => device.thingName)];
    const deviceIds = [
      ...bindings.map((binding) => binding.device.id),
      ...unboundDevices.map((device) => device.id),
    ];

    const bindingCountsResult = await this.experimentDeviceRepository.countByDevices(deviceIds);
    if (bindingCountsResult.isFailure()) {
      return failure(bindingCountsResult.error);
    }
    const bindingCounts = bindingCountsResult.value;
    const reportedByClientId = this.foldDeviceStats(stats ?? []);

    const entryFor = (
      device: ExperimentDeviceDto["device"],
      binding: ExperimentDeviceEntryDto["binding"],
      canView: boolean,
    ): ExperimentDeviceEntryDto => {
      const recent = observed.get(device.thingName);
      const identity: ExperimentDeviceIdentityDto = {
        ...device,
        boundExperimentCount: bindingCounts.get(device.id) ?? 0,
      };
      return {
        device: identity,
        clientId: device.thingName,
        binding,
        connectivity: null,
        lastDataAt: null,
        recentData: recent
          ? { measurementCount: recent.count, lastDataAt: recent.lastDataAt }
          : null,
        reported: reportedByClientId.get(device.thingName) ?? null,
        canView,
      };
    };

    // A binding to an experiment the caller reads (non-publicly, checked above)
    // is itself a read path onto the device, so bound rows never need a walk.
    const bound = bindings.map((binding) =>
      entryFor(binding.device, { addedBy: binding.addedBy, addedAt: binding.addedAt }, true),
    );

    const unbound = unboundDevices.map((device) => entryFor(toIdentity(device), null, false));

    const registered = new Set(thingNames);
    const unregistered: ExperimentDeviceEntryDto[] = [];
    for (const [clientId, row] of observed) {
      if (!registered.has(clientId)) {
        unregistered.push({
          device: null,
          clientId,
          binding: null,
          connectivity: null,
          lastDataAt: null,
          recentData: { measurementCount: row.count, lastDataAt: row.lastDataAt },
          reported: reportedByClientId.get(clientId) ?? null,
          canView: false,
        });
      }
    }

    const candidates = [...bound, ...byFreshest(unbound), ...byFreshest(unregistered)];
    const registeredAt = new Map([
      ...bindings.map(({ device, registeredAt }) => [device.thingName, registeredAt] as const),
      ...unboundDevices.map((device) => [device.thingName, device.createdAt] as const),
    ]);
    const view =
      query.page === undefined
        ? undefined
        : experimentDevicesPage(candidates, registeredAt, { ...query, page: query.page });
    const devices = view?.items ?? candidates;
    const selected = view?.selected;
    const visible = selected ? [...devices, selected] : devices;
    const visibleThings = visible.flatMap(({ device }) => (device ? [device.thingName] : []));

    const [connectivity, activityResult] = await Promise.all([
      this.lookupConnectivity(visibleThings),
      this.lookupActivity(
        view ? visibleThings : unboundDevices.map((device) => device.thingName),
        source,
      ),
      Promise.all(
        visible.map(async (entry) => {
          if (entry.device && !entry.binding) {
            entry.canView = await this.canViewDevice(userId, entry.device.id);
          }
        }),
      ),
    ]);
    if (activityResult.isFailure()) {
      return failure(activityResult.error);
    }
    const activity = activityResult.value;
    const lastActivity =
      boundActivity && activity ? new Map([...boundActivity, ...activity]) : null;
    for (const entry of visible) {
      if (!entry.device) continue;
      const thing = connectivity?.get(entry.clientId);
      entry.connectivity = thing
        ? { connected: thing.connected, lastSeenAt: thing.lastSeenAt }
        : null;
      entry.lastDataAt = lastActivity?.get(entry.clientId) ?? null;
    }

    return success({
      devices,
      ...(view && { pagination: { ...view.pagination, ...(selected && { selected }) } }),
      window,
      pipelineUnavailable: publishers === null || lastActivity === null || stats === null,
    });
  }

  private async canViewDevice(userId: string, deviceId: string): Promise<boolean> {
    const decision = await this.authorizationService.can(userId, {
      resourceType: "device",
      resourceId: deviceId,
      action: "read",
    });
    return decision.allow;
  }

  /**
   * One reported fact set per client id. The gold table carries a row per
   * firmware the device ran, so measurements sum across them while the
   * descriptive fields come from the newest row.
   */
  private foldDeviceStats(
    rows: ExperimentDeviceStatsRow[],
  ): Map<string, ExperimentDeviceReportedDto> {
    const folded = new Map<string, ExperimentDeviceReportedDto>();

    for (const row of [...rows].sort(byNewestFirmware)) {
      if (row.clientId === null) {
        continue;
      }

      const existing = folded.get(row.clientId);
      if (existing) {
        existing.totalMeasurements += row.totalMeasurements;
        continue;
      }

      folded.set(row.clientId, {
        deviceName: row.deviceName,
        firmware: row.firmware,
        version: row.version,
        battery: row.battery,
        totalMeasurements: row.totalMeasurements,
        lastReportedAt: row.lastReportedAt,
      });
    }

    return folded;
  }

  // Every lookup below is an enrichment, never a gate. On the warehouse a failure
  // degrades to null so the roster still renders, with the source's facts flagged.
  // On the store it fails the read, which `readFrom` answers from the warehouse.
  private async lookupFacts(
    experimentId: string,
    now: Date,
    source: DeviceDataSource,
  ): Promise<Result<ExperimentDeviceFacts>> {
    const window = {
      from: new Date(now.getTime() - OBSERVATION_WINDOW_MS).toISOString(),
      to: now.toISOString(),
    };
    const [publishers, stats] = await Promise.all([
      this.lookupPublishers(experimentId, window, source),
      this.lookupDeviceStats(experimentId, source),
    ]);
    if (publishers.isFailure()) {
      return failure(publishers.error);
    }
    if (stats.isFailure()) {
      return failure(stats.error);
    }
    return success({ window, publishers: publishers.value, stats: stats.value });
  }

  private async lookupDeviceStats(
    experimentId: string,
    source: DeviceDataSource,
  ): Promise<Result<ExperimentDeviceStatsRow[] | null>> {
    const result = await this.dataSource
      .readsFor(source)
      .getExperimentDeviceStats(experimentId, DEVICE_STATS_LIMIT);
    if (result.isFailure() && source === "warehouse") {
      this.logger.warn({
        msg: "Experiment device stats lookup failed; reported facts render as unknown",
        operation: "listExperimentDevices",
        experimentId,
        errorCode: result.error.code,
      });
      return success(null);
    }
    return result;
  }

  private async lookupPublishers(
    experimentId: string,
    window: { from: string; to: string },
    source: DeviceDataSource,
  ): Promise<Result<ExperimentPublisherRow[] | null>> {
    const result = await this.dataSource
      .readsFor(source)
      .getExperimentPublishers(experimentId, window.from, window.to, PUBLISHER_LIMIT);
    if (result.isFailure() && source === "warehouse") {
      this.logger.warn({
        msg: "Experiment publisher lookup failed; observed devices render as unknown",
        operation: "listExperimentDevices",
        experimentId,
        errorCode: result.error.code,
      });
      return success(null);
    }
    return result;
  }

  private async lookupActivity(
    thingNames: string[],
    source: DeviceDataSource,
  ): Promise<Result<Map<string, string | null> | null>> {
    if (thingNames.length === 0) {
      return success(new Map());
    }
    const result = await this.dataSource.readsFor(source).getDevicesLastActivity(thingNames);
    if (result.isFailure() && source === "warehouse") {
      this.logger.warn({
        msg: "Last-activity lookup failed; devices render as unknown",
        operation: "listExperimentDevices",
        errorCode: result.error.code,
      });
      return success(null);
    }
    return result;
  }

  private async lookupConnectivity(
    thingNames: string[],
  ): Promise<Map<string, ThingConnectivity> | null> {
    // Nothing to ask is an empty answer, not a failure: null is reserved for a
    // lookup that broke, as it is for the warehouse reads above.
    if (thingNames.length === 0) {
      return new Map();
    }
    const result = await this.awsPort.searchThingsConnectivity(thingNames);
    if (result.isFailure()) {
      this.logger.warn({
        msg: "Fleet-index connectivity lookup failed; devices render as unknown",
        operation: "listExperimentDevices",
        errorCode: result.error.code,
      });
      return null;
    }
    return result.value;
  }
}

function toIdentity(device: IotDeviceDto): ExperimentDeviceDto["device"] {
  return {
    id: device.id,
    thingName: device.thingName,
    serialNumber: device.serialNumber,
    name: device.name,
    deviceType: device.deviceType,
    status: device.status,
  };
}

/**
 * Newest processing time first, then the higher firmware, version, device name and battery, a null
 * lowest on each. Spark processes a batch at one time, so a device's groups can tie on time, and
 * the order is total over what the tab shows, so the source's row order never picks the row.
 */
function byNewestFirmware(a: ExperimentDeviceStatsRow, b: ExperimentDeviceStatsRow): number {
  return (
    compareNullsLowest(b.lastReportedAt, a.lastReportedAt) ||
    FirmwareVersion.compare(b.firmware, a.firmware) ||
    FirmwareVersion.compare(b.version, a.version) ||
    compareNullsLowest(b.deviceName, a.deviceName) ||
    compareNullsLowest(b.battery, a.battery)
  );
}

function compareNullsLowest<T extends string | number>(a: T | null, b: T | null): number {
  if (a === null || b === null) {
    return Number(a !== null) - Number(b !== null);
  }
  return Number(a > b) - Number(a < b);
}

/** Most recent arrival in this experiment first; never-seen rows last. */
function byFreshest(entries: ExperimentDeviceEntryDto[]): ExperimentDeviceEntryDto[] {
  return [...entries].sort(
    (a, b) =>
      (b.recentData?.lastDataAt ?? "").localeCompare(a.recentData?.lastDataAt ?? "") ||
      a.clientId.localeCompare(b.clientId),
  );
}
