import { Injectable, Logger } from "@nestjs/common";

import type { IotFleetMonitoring, MonitoringBucket } from "@repo/api/domains/iot/iot.schema";

import { Result, failure, success } from "../../../../common/utils/fp-utils";
import type { DeviceDataSource } from "../../../core/models/device-data.model";
import type {
  GroupLifecycleEventRow,
  GroupThroughputRow,
} from "../../../core/ports/device-reads.port";
import { IotDeviceRepository } from "../../../core/repositories/iot-device.repository";
import { DeviceDataSourceService } from "../../services/device-data-source.service";

export interface FleetMonitoringWindow {
  from: string;
  to: string;
  bucket: MonitoringBucket;
}

interface FleetFacts {
  activity: Map<string, string | null> | null;
  throughput: GroupThroughputRow[] | null;
  events: GroupLifecycleEventRow[] | null;
}

/** Latest-first event cap: enough for a busy window without unbounded payloads. */
const EVENT_LIMIT = 200;

const BUCKET_MS = { hour: 3_600_000, day: 86_400_000 } as const;

/** Bucket count of the window, for sizing the grouped scans' row ceilings. */
function bucketsInWindow(window: FleetMonitoringWindow): number {
  const span = new Date(window.to).getTime() - new Date(window.from).getTime();
  return Math.ceil(span / BUCKET_MS[window.bucket]) + 1;
}

/**
 * The devices overview's one orchestrated read, over every device the caller
 * can read: last-data, per-device throughput and lifecycle events, each as ONE
 * grouped scan over the fleet's thing names. Identity and live connectivity
 * stay on the list endpoint. On the warehouse a fact failing sets
 * `pipelineUnavailable` and empties that fact, never the response; on the store
 * it reads every fact again from the warehouse, so one answer never mixes the two.
 */
@Injectable()
export class GetIotFleetMonitoringUseCase {
  private readonly logger = new Logger(GetIotFleetMonitoringUseCase.name);

  constructor(
    private readonly deviceRepository: IotDeviceRepository,
    private readonly dataSource: DeviceDataSourceService,
  ) {}

  async execute(
    userId: string,
    window: FleetMonitoringWindow,
    source: DeviceDataSource,
  ): Promise<Result<IotFleetMonitoring>> {
    this.logger.log({
      msg: "Getting fleet monitoring",
      operation: "getIotFleetMonitoring",
      userId,
      bucket: window.bucket,
      source,
    });

    const devicesResult = await this.deviceRepository.listAccessible(userId);
    if (devicesResult.isFailure()) {
      return devicesResult;
    }

    const devices = devicesResult.value;
    if (devices.length === 0) {
      return success({ devices: [], throughput: [], events: [], pipelineUnavailable: false });
    }

    const thingNames = devices.map((device) => device.thingName);
    const deviceIdByThing = new Map(devices.map((device) => [device.thingName, device.id]));

    const factsResult = await this.dataSource.readFrom(source, (readSource) =>
      this.lookupFacts(thingNames, window, readSource),
    );
    if (factsResult.isFailure()) {
      return failure(factsResult.error);
    }
    const { activity, throughput, events } = factsResult.value;

    const toDeviceId = (clientId: string | null) =>
      clientId === null ? null : (deviceIdByThing.get(clientId) ?? null);

    return success({
      devices: devices.map((device) => ({
        deviceId: device.id,
        lastDataAt: activity?.get(device.thingName) ?? null,
      })),
      throughput: (throughput ?? []).map((row) => ({
        bucketStart: row.bucketStart,
        deviceId: toDeviceId(row.clientId),
        count: row.count,
      })),
      events: (events ?? []).map((row) => ({
        deviceId: toDeviceId(row.clientId),
        eventType: row.eventType,
        eventTimestamp: row.eventTimestamp,
        disconnectReason: row.disconnectReason,
      })),
      pipelineUnavailable: activity === null || throughput === null || events === null,
    });
  }

  private async lookupFacts(
    thingNames: string[],
    window: FleetMonitoringWindow,
    source: DeviceDataSource,
  ): Promise<Result<FleetFacts>> {
    const [activity, throughput, events] = await Promise.all([
      this.lookupActivity(thingNames, source),
      this.lookupThroughput(
        thingNames,
        window,
        bucketsInWindow(window) * thingNames.length,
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
    if (events.isFailure()) {
      return failure(events.error);
    }
    return success({
      activity: activity.value,
      throughput: throughput.value,
      events: events.value,
    });
  }

  // On the warehouse a failed fact degrades to null; on the store it fails the read, which
  // `readFrom` answers from the warehouse.
  private async lookupActivity(
    thingNames: string[],
    source: DeviceDataSource,
  ): Promise<Result<Map<string, string | null> | null>> {
    const result = await this.dataSource.readsFor(source).getDevicesLastActivity(thingNames);
    if (result.isFailure() && source === "warehouse") {
      this.warn("Warehouse last-activity lookup failed", result);
      return success(null);
    }
    return result;
  }

  private async lookupThroughput(
    thingNames: string[],
    window: FleetMonitoringWindow,
    limit: number,
    source: DeviceDataSource,
  ): Promise<Result<GroupThroughputRow[] | null>> {
    const result = await this.dataSource
      .readsFor(source)
      .getDevicesThroughput(thingNames, window.from, window.to, window.bucket, limit);
    if (result.isFailure() && source === "warehouse") {
      this.warn("Warehouse throughput lookup failed", result);
      return success(null);
    }
    return result;
  }

  private async lookupEvents(
    thingNames: string[],
    window: FleetMonitoringWindow,
    source: DeviceDataSource,
  ): Promise<Result<GroupLifecycleEventRow[] | null>> {
    const result = await this.dataSource
      .readsFor(source)
      .getDevicesLifecycleEvents(thingNames, window.from, window.to, EVENT_LIMIT);
    if (result.isFailure() && source === "warehouse") {
      this.warn("Warehouse lifecycle-event lookup failed", result);
      return success(null);
    }
    return result;
  }

  private warn(msg: string, result: { error: { code: string } }) {
    this.logger.warn({
      msg,
      operation: "getIotFleetMonitoring",
      errorCode: result.error.code,
    });
  }
}
