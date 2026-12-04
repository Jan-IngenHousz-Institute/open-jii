import type { Result } from "../../../common/utils/fp-utils";
import type { DeviceReads, MonitoringReadOptions } from "./device-reads.port";

/** Injection token for the IoT Databricks port */
export const IOT_DATABRICKS_PORT = Symbol("IOT_DATABRICKS_PORT");

/** One (bucket, device) measurement count for a group of things. */
export interface GroupThroughputRow {
  bucketStart: string | null;
  clientId: string | null;
  count: number;
}

/** One (bucket, experiment) measurement count aggregated across a group. */
export interface GroupExperimentRow {
  bucketStart: string | null;
  experimentId: string | null;
  count: number;
}

/** A (thing, firmware version) pair with its most recent sighting. */
export interface GroupFirmwareRow {
  clientId: string | null;
  version: string | null;
  lastSeen: string | null;
}

/** A broker lifecycle event carrying which thing it belongs to. */
export interface GroupLifecycleEventRow {
  clientId: string | null;
  eventType: string | null;
  eventTimestamp: string | null;
  disconnectReason: string | null;
}

/**
 * Every pipeline-computed fact about a device. Live connectivity is not
 * here; it comes from AWS directly.
 */
export interface DatabricksPort extends DeviceReads {
  getDevicesThroughput(
    thingNames: string[],
    from: string,
    to: string,
    bucket: "hour" | "day",
    limit: number,
    options?: MonitoringReadOptions,
  ): Promise<Result<GroupThroughputRow[]>>;
  getDevicesLifecycleEvents(
    thingNames: string[],
    from: string,
    to: string,
    limit: number,
    options?: MonitoringReadOptions,
  ): Promise<Result<GroupLifecycleEventRow[]>>;
  getDevicesDataByExperiment(
    thingNames: string[],
    from: string,
    to: string,
    bucket: "hour" | "day",
    limit: number,
  ): Promise<Result<GroupExperimentRow[]>>;
  getDevicesFirmware(
    thingNames: string[],
    from: string,
    to: string,
    limit: number,
  ): Promise<Result<GroupFirmwareRow[]>>;
}
