import type { Result } from "../../../common/utils/fp-utils";
import type { DeviceLifecycleEventRow } from "../models/device-lifecycle-event.model";

/** Capture times from `from` to `to`, both included. */
export interface DeviceWindow {
  from: string;
  to: string;
}

/** One time bucket of measurement volume, attributed to an experiment. */
export interface DeviceThroughputRow {
  bucketStart: string | null;
  experimentId: string | null;
  count: number;
}

/** Average reported battery for one time bucket; null when none was reported. */
export interface DeviceBatteryRow {
  bucketStart: string | null;
  averageBattery: number | null;
  sampleCount?: number;
  reportedCount?: number;
  latestAt?: string | null;
  latestBattery?: number | null;
  lastReportedAt?: string | null;
}

/** Measurement counts and metadata coverage per payload-shape combination. */
export interface DevicePayloadBreakdownRow {
  deviceVersion: string | null;
  protocolId: string | null;
  workbookVersionId: string | null;
  workbookRunId: string | null;
  count: number;
  withGps: number;
  withBattery: number;
}

/** Measurement count per macro; a measurement can carry several macros. */
export interface DeviceMacroRow {
  macroId: string | null;
  count: number;
}

/** One (time bucket, version) group; a version reappears in later buckets. */
export interface DeviceFirmwareVersionRow {
  version: string | null;
  firstSeen: string | null;
  lastSeen: string | null;
  count: number;
}

/** One measurement as stored, for the row-level view behind the aggregates. */
export interface DeviceMeasurementRow {
  timestamp: string | null;
  experimentId: string | null;
  protocolId: string | null;
  workbookVersionId: string | null;
  deviceVersion: string | null;
  battery: number | null;
  latitude: number | null;
  longitude: number | null;
  sample: string | null;
}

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
 * One (device, firmware) group as the gold device table aggregates it, scoped
 * to one experiment. A device that reported several firmware versions has one
 * row each, so callers fold by `clientId`.
 */
export interface ExperimentDeviceStatsRow {
  clientId: string | null;
  deviceName: string | null;
  firmware: string | null;
  version: string | null;
  battery: number | null;
  lastReportedAt: string | null;
}

/** One time bucket of one device's measurement volume inside one experiment. */
export interface ExperimentDeviceSeriesRow {
  bucketStart: string | null;
  count: number;
}

/** One publisher's volume and last arrival inside one experiment's data. */
export interface ExperimentPublisherRow {
  clientId: string | null;
  count: number;
  lastDataAt: string | null;
}

/** The warehouse can return part of a result; the store reads every row or fails. */
export interface MonitoringReadOptions {
  requireComplete: boolean;
}

/**
 * A device's reads, which the warehouse and the serving store both answer. A read given
 * `experimentIds` returns rows of those experiments only, and the rows no experiment claims.
 */
export interface DeviceReads {
  getDeviceLastActivity(
    thingName: string,
    experimentIds: string[],
  ): Promise<Result<{ lastDataAt: string | null }>>;
  /** The experiments the device's rows claim, in the window when one is given. */
  getDeviceExperimentIds(thingName: string, window?: DeviceWindow): Promise<Result<string[]>>;
  getDeviceLifecycleEvents(
    thingName: string,
    from: string,
    to: string,
    limit: number,
  ): Promise<Result<DeviceLifecycleEventRow[]>>;
  getDeviceThroughput(
    thingName: string,
    experimentIds: string[],
    from: string,
    to: string,
    bucket: "hour" | "day",
  ): Promise<Result<DeviceThroughputRow[]>>;
  getDeviceBatterySeries(
    thingName: string,
    experimentIds: string[],
    from: string,
    to: string,
    bucket: "hour" | "day",
  ): Promise<Result<DeviceBatteryRow[]>>;
  getDevicePayloadBreakdown(
    thingName: string,
    experimentIds: string[],
    from: string,
    to: string,
  ): Promise<Result<DevicePayloadBreakdownRow[]>>;
  getDeviceMacroBreakdown(
    thingName: string,
    experimentIds: string[],
    from: string,
    to: string,
  ): Promise<Result<DeviceMacroRow[]>>;
  getDeviceFirmwareHistory(
    thingName: string,
    experimentIds: string[],
    from: string,
    to: string,
    bucket: "hour" | "day",
  ): Promise<Result<DeviceFirmwareVersionRow[]>>;
  getDeviceRecentMeasurements(
    thingName: string,
    experimentIds: string[],
    from: string,
    to: string,
    limit: number,
  ): Promise<Result<DeviceMeasurementRow[]>>;
  getDevicesLastActivity(
    thingNames: string[],
    options?: MonitoringReadOptions,
  ): Promise<Result<Map<string, string | null>>>;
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
  getExperimentPublishers(
    experimentId: string,
    from: string,
    to: string,
    limit: number,
  ): Promise<Result<ExperimentPublisherRow[]>>;
  /** The warehouse's device view is folded over all time and keeps no capture times to window on. */
  getExperimentDeviceStats(
    experimentId: string,
    from: string,
    to: string,
    limit: number,
  ): Promise<Result<ExperimentDeviceStatsRow[]>>;
  getExperimentDeviceSeries(
    experimentId: string,
    clientId: string,
    from: string,
    to: string,
    bucket: "hour" | "day",
  ): Promise<Result<ExperimentDeviceSeriesRow[]>>;
}
