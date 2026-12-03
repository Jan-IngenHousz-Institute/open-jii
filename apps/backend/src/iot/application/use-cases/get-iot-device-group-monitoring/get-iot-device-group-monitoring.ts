import { Inject, Injectable, Logger } from "@nestjs/common";
import { createHash } from "node:crypto";

import type {
  GroupMonitoringListQuery,
  IotDeviceGroupMonitoring,
} from "@repo/api/domains/iot/device-group/iot-device-group.schema";

import { Result, failure, success } from "../../../../common/utils/fp-utils";
import type { DeviceDataSource } from "../../../core/models/device-data.model";
import { FirmwareVersion } from "../../../core/models/firmware-version.model";
import type { IotDeviceGroupMemberThingDto } from "../../../core/models/iot-device-group.model";
import { AWS_PORT } from "../../../core/ports/aws.port";
import type { AwsPort, ThingConnectivity } from "../../../core/ports/aws.port";
import type {
  GroupExperimentRow,
  GroupFirmwareRow,
  GroupLifecycleEventRow,
  GroupThroughputRow,
} from "../../../core/ports/device-reads.port";
import { GROUP_MONITORING_CACHE } from "../../../core/ports/group-monitoring-cache.port";
import type {
  GroupMonitoringCache,
  GroupMonitoringFacts,
} from "../../../core/ports/group-monitoring-cache.port";
import { IotDeviceGroupRepository } from "../../../core/repositories/iot-device-group.repository";
import { DeviceDataSourceService } from "../../services/device-data-source.service";
import { groupMonitoringPage } from "./group-monitoring-page";

export interface MonitoringWindow {
  from: string;
  to: string;
  bucket: "hour" | "day";
}

const NO_FACTS: GroupMonitoringFacts = {
  activity: null,
  throughput: null,
  dataByExperiment: null,
  firmware: null,
  events: null,
};

const EMPTY_MONITORING: IotDeviceGroupMonitoring = {
  members: [],
  throughput: [],
  dataByExperiment: [],
  firmware: [],
  events: [],
  pipelineUnavailable: false,
};

/** Latest-first event cap: enough for a busy window without unbounded payloads. */
const EVENT_LIMIT = 200;

/** A member rarely runs many versions in one window; a ceiling, not a target. */
const FIRMWARE_VERSIONS_PER_MEMBER = 25;

/** Distinct experiments a group plausibly feeds per bucket; member-independent. */
const EXPERIMENTS_PER_BUCKET = 25;

const BUCKET_MS = { hour: 3_600_000, day: 86_400_000 } as const;

/** Bucket count of the window, for sizing the grouped scans' row ceilings. */
function bucketsInWindow(window: MonitoringWindow): number {
  const span = new Date(window.to).getTime() - new Date(window.from).getTime();
  return Math.ceil(span / BUCKET_MS[window.bucket]) + 1;
}

/**
 * The group dashboard's one orchestrated read: live connectivity from the
 * fleet index, then last-data, per-member throughput, and lifecycle events
 * from the source, each as ONE grouped scan over the member thing names.
 * On the warehouse the facts share one health flag: any of them failing sets
 * `pipelineUnavailable` and empties the affected facts, never the roster. On
 * the store a failed fact reads every fact again from the warehouse, so one
 * answer never mixes the two.
 */
@Injectable()
export class GetIotDeviceGroupMonitoringUseCase {
  private readonly logger = new Logger(GetIotDeviceGroupMonitoringUseCase.name);

  constructor(
    private readonly groupRepository: IotDeviceGroupRepository,
    @Inject(GROUP_MONITORING_CACHE)
    private readonly cache: GroupMonitoringCache,
    @Inject(AWS_PORT)
    private readonly awsPort: AwsPort,
    private readonly dataSource: DeviceDataSourceService,
  ) {}

  async execute(
    groupId: string,
    window: MonitoringWindow,
    source: DeviceDataSource,
    query: GroupMonitoringListQuery = {},
  ): Promise<Result<IotDeviceGroupMonitoring>> {
    const membersResult = await this.groupRepository.listMemberThings(groupId);
    if (membersResult.isFailure()) {
      return membersResult;
    }

    const members = membersResult.value;
    if (members.length === 0) {
      return success(groupMonitoringPage(EMPTY_MONITORING, query, Date.now()));
    }

    // The roster signature keeps membership and device labels current even within the TTL.
    const roster = createHash("sha256").update(JSON.stringify(members)).digest("hex");
    const scope = [groupId, window.from, window.to, window.bucket, roster];
    const thingNames = members.map((member) => member.thingName);

    // The fleet index is no source's, so it is read beside the source's facts, outside the
    // store's deadline. Only the store counts a capture sent twice once, so each source keeps its
    // own facts, and a store request the warehouse answers reuses the warehouse's. Only a warehouse
    // load runs without a store deadline, so only it may be shared.
    const [connectivity, factsResult] = await Promise.all([
      this.cache.getOrLoadConnectivity(JSON.stringify(scope), () =>
        this.lookupConnectivity(thingNames),
      ),
      this.dataSource.readFrom(source, (readSource) =>
        this.cache.getOrLoadFacts(
          JSON.stringify([readSource, ...scope]),
          () => this.lookupFacts(thingNames, window, readSource),
          readSource === "warehouse",
        ),
      ),
    ]);
    if (factsResult.isFailure()) {
      this.warn("Monitoring facts lookup failed", factsResult);
    }
    const facts = factsResult.isSuccess() ? factsResult.value : NO_FACTS;

    return success(
      groupMonitoringPage(this.monitoring(members, connectivity, facts), query, Date.now()),
    );
  }

  private monitoring(
    members: IotDeviceGroupMemberThingDto[],
    connectivity: Map<string, ThingConnectivity> | null,
    { activity, throughput, dataByExperiment, firmware, events }: GroupMonitoringFacts,
  ): IotDeviceGroupMonitoring {
    const deviceIdByThing = new Map(members.map((member) => [member.thingName, member.deviceId]));
    const toDeviceId = (clientId: string | null) =>
      clientId === null ? null : (deviceIdByThing.get(clientId) ?? null);

    const pipelineUnavailable =
      activity === null ||
      throughput === null ||
      dataByExperiment === null ||
      firmware === null ||
      events === null;

    return {
      members: members.map((member) => {
        const thing = connectivity?.get(member.thingName);
        return {
          deviceId: member.deviceId,
          name: member.name,
          serialNumber: member.serialNumber,
          deviceType: member.deviceType,
          connectivity: thing ? { connected: thing.connected, lastSeenAt: thing.lastSeenAt } : null,
          lastDataAt: activity?.get(member.thingName) ?? null,
        };
      }),
      throughput: (throughput ?? []).map((row) => ({
        bucketStart: row.bucketStart,
        deviceId: toDeviceId(row.clientId),
        count: row.count,
      })),
      dataByExperiment: dataByExperiment ?? [],
      firmware: this.latestFirmwarePerMember(firmware ?? []).map((row) => ({
        deviceId: toDeviceId(row.clientId),
        version: row.version,
        lastSeen: row.lastSeen,
      })),
      events: (events ?? []).map((row) => ({
        deviceId: toDeviceId(row.clientId),
        eventType: row.eventType,
        eventTimestamp: row.eventTimestamp,
        disconnectReason: row.disconnectReason,
      })),
      pipelineUnavailable,
    };
  }

  private async lookupConnectivity(
    thingNames: string[],
  ): Promise<Map<string, ThingConnectivity> | null> {
    const result = await this.awsPort.searchThingsConnectivity(thingNames);
    if (result.isFailure()) {
      this.warn("Fleet-index connectivity lookup failed; members render as unknown", result);
      return null;
    }
    return result.value;
  }

  // One grouped scan per fact family, all in flight together: the dashboard's
  // latency is the slowest scan, not the sum.
  // Row ceilings derived from the window and roster keep one dashboard load
  // from returning an unbounded result set. Throughput's ceiling is exact
  // (one row per bucket and member); the experiment and firmware ceilings
  // are generous heuristics, so those lookups detect overflow and degrade
  // rather than ever report a truncated result as complete.
  private async lookupFacts(
    thingNames: string[],
    window: MonitoringWindow,
    source: DeviceDataSource,
  ): Promise<Result<GroupMonitoringFacts>> {
    const buckets = bucketsInWindow(window);
    const [activity, throughput, dataByExperiment, firmware, events] = await Promise.all([
      this.lookupActivity(thingNames, source),
      this.lookupThroughput(thingNames, window, buckets * thingNames.length, source),
      this.lookupDataByExperiment(thingNames, window, buckets * EXPERIMENTS_PER_BUCKET, source),
      this.lookupFirmware(
        thingNames,
        window,
        FIRMWARE_VERSIONS_PER_MEMBER * thingNames.length,
        source,
      ),
      this.lookupEvents(thingNames, window, source),
    ]);
    if (activity.isFailure()) {
      return failure(activity.error);
    }
    if (throughput.isFailure()) {
      return failure(throughput.error);
    }
    if (dataByExperiment.isFailure()) {
      return failure(dataByExperiment.error);
    }
    if (firmware.isFailure()) {
      return failure(firmware.error);
    }
    if (events.isFailure()) {
      return failure(events.error);
    }
    return success({
      activity: activity.value,
      throughput: throughput.value,
      dataByExperiment: dataByExperiment.value,
      firmware: firmware.value,
      events: events.value,
    });
  }

  // On the warehouse a failed fact degrades to null; on the store it fails the read, which
  // `readFrom` answers from the warehouse.
  private async lookupActivity(
    thingNames: string[],
    source: DeviceDataSource,
  ): Promise<Result<Map<string, string | null> | null>> {
    const result = await this.dataSource.readsFor(source).getDevicesLastActivity(thingNames, {
      requireComplete: true,
    });
    if (result.isFailure() && source === "warehouse") {
      this.warn("Warehouse last-activity lookup failed", result);
      return success(null);
    }
    return result;
  }

  private async lookupThroughput(
    thingNames: string[],
    window: MonitoringWindow,
    limit: number,
    source: DeviceDataSource,
  ): Promise<Result<GroupThroughputRow[] | null>> {
    const result = await this.dataSource
      .readsFor(source)
      .getDevicesThroughput(thingNames, window.from, window.to, window.bucket, limit, {
        requireComplete: true,
      });
    if (result.isFailure() && source === "warehouse") {
      this.warn("Warehouse throughput lookup failed", result);
      return success(null);
    }
    return result;
  }

  private async lookupDataByExperiment(
    thingNames: string[],
    window: MonitoringWindow,
    limit: number,
    source: DeviceDataSource,
  ): Promise<Result<GroupExperimentRow[] | null>> {
    // One row past the ceiling: receiving it means the result is incomplete.
    const result = await this.dataSource
      .readsFor(source)
      .getDevicesDataByExperiment(thingNames, window.from, window.to, window.bucket, limit + 1);
    if (result.isFailure() && source === "warehouse") {
      this.warn("Warehouse data-by-experiment lookup failed", result);
      return success(null);
    }
    if (result.isFailure()) {
      return result;
    }
    if (result.value.length > limit) {
      this.logger.warn({
        msg: "Data-by-experiment result exceeded its ceiling; degrading instead of truncating",
        operation: "getIotDeviceGroupMonitoring",
        limit,
      });
      return success(null);
    }
    return result;
  }

  private async lookupFirmware(
    thingNames: string[],
    window: MonitoringWindow,
    limit: number,
    source: DeviceDataSource,
  ): Promise<Result<GroupFirmwareRow[] | null>> {
    // One row past the ceiling: receiving it means the result is incomplete,
    // and a truncated set could misstate a member's current version.
    const result = await this.dataSource
      .readsFor(source)
      .getDevicesFirmware(thingNames, window.from, window.to, limit + 1);
    if (result.isFailure() && source === "warehouse") {
      this.warn("Warehouse firmware lookup failed", result);
      return success(null);
    }
    if (result.isFailure()) {
      return result;
    }
    if (result.value.length > limit) {
      this.logger.warn({
        msg: "Firmware result exceeded its ceiling; degrading instead of truncating",
        operation: "getIotDeviceGroupMonitoring",
        limit,
      });
      return success(null);
    }
    return result;
  }

  private async lookupEvents(
    thingNames: string[],
    window: MonitoringWindow,
    source: DeviceDataSource,
  ): Promise<Result<GroupLifecycleEventRow[] | null>> {
    const result = await this.dataSource
      .readsFor(source)
      .getDevicesLifecycleEvents(thingNames, window.from, window.to, EVENT_LIMIT, {
        requireComplete: true,
      });
    if (result.isFailure() && source === "warehouse") {
      this.warn("Warehouse lifecycle-event lookup failed", result);
      return success(null);
    }
    return result;
  }

  /**
   * A member's current version is its most recently seen one in the window. Captures from two
   * sensors can share a time, and neither source orders such a tie, so the higher version wins.
   */
  private latestFirmwarePerMember(rows: GroupFirmwareRow[]): GroupFirmwareRow[] {
    const latest = new Map<string, GroupFirmwareRow>();
    for (const row of rows) {
      if (row.clientId === null || row.lastSeen === null) continue;
      const current = latest.get(row.clientId);
      const isTie = current?.lastSeen === row.lastSeen;
      const isHigherVersion = FirmwareVersion.compare(row.version, current?.version ?? null) > 0;
      if (
        current?.lastSeen == null ||
        row.lastSeen > current.lastSeen ||
        (isTie && isHigherVersion)
      ) {
        latest.set(row.clientId, row);
      }
    }
    return [...latest.values()];
  }

  private warn(msg: string, result: { error: { code: string } }) {
    this.logger.warn({
      msg,
      operation: "getIotDeviceGroupMonitoring",
      errorCode: result.error.code,
    });
  }
}
