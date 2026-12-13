// Historical Equipment behavior, retained only as a synthetic fixture parity oracle.
import { canonicalSerial } from "../../../modules/equipment/core/rules/unit-identity.ts";
import type {
  TelemetryBatch,
  TelemetryDailyCount,
  TelemetryHealth,
  TelemetryKind,
  TelemetryObservation,
} from "../../../modules/telemetry/core/models/telemetry.ts";

type ObjectValue = Record<string, unknown>;
function object(value: unknown): ObjectValue {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as ObjectValue)
    : {};
}
function text(value: unknown) {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}
function numeric(value: unknown) {
  if (value === null || value === undefined || value === "" || typeof value === "boolean")
    return undefined;
  const number =
    typeof value === "number"
      ? value
      : typeof value === "bigint" || typeof value === "string"
        ? Number(value)
        : NaN;
  return Number.isFinite(number) ? number : undefined;
}
function boolean(value: unknown) {
  return value === true || value === "true"
    ? true
    : value === false || value === "false"
      ? false
      : undefined;
}
function payloadOf(row: ObjectValue) {
  if (typeof row.payload !== "string") return object(row.payload);
  try {
    return object(JSON.parse(row.payload));
  } catch {
    return {};
  }
}
function measurementSensorId(payload: ObjectValue) {
  const metadata = object(payload.metadata);
  // The producer permanently supports v2 fallback, even on current firmware.
  // Choose the first present documented identity; never use a name or port.
  return payload.sensor_id ?? metadata.sensor_id ?? metadata.device_id ?? metadata.deviceID;
}
function identity(kind: TelemetryKind, value: unknown, rig = false) {
  if (typeof value !== "string") return undefined;
  try {
    const id = canonicalSerial(kind, value, rig ? "calibration-rig" : "standard");
    if (/^(00:)+00$|^(FF:)+FF$/i.test(id)) return undefined;
    return id;
  } catch {
    return undefined;
  }
}
function timestamp(value: unknown, now: Date) {
  const input =
    value instanceof Date && Number.isFinite(value.getTime()) ? value.toISOString() : text(value);
  if (!input || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z$/.test(input)) return undefined;
  const time = new Date(input);
  if (
    !Number.isFinite(time.getTime()) ||
    time.toISOString().slice(0, 10) !== input.slice(0, 10) ||
    time.getUTCFullYear() < 2000 ||
    time.getTime() > now.getTime() + 300_000
  )
    return undefined;
  return time.toISOString();
}
function eventKind(row: ObjectValue, payload: ObjectValue) {
  const schema = text(payload.schema)?.toLowerCase() ?? "";
  if (text(row.client_id)?.startsWith("ambit_calibration_1")) return "rig";
  if (schema === "ambit.device/1") return "device";
  if (/^ambyte\.telemetry\//.test(schema)) return "heartbeat";
  if (
    /^ambit\.(trace|spectrum)\//.test(schema) ||
    (/AMBYTE/i.test(text(row.device_name) ?? "") &&
      text(payload.tag)?.toUpperCase() === "MEASUREMENT")
  )
    return "measurement";
  if (
    text(row.device_family)?.toLowerCase() === "multispeq" ||
    /^MULTISPEQ/i.test(text(row.device_name) ?? "")
  )
    return "multispeq";
  return undefined;
}
function healthOf(payload: ObjectValue): TelemetryHealth | undefined {
  const health = object(payload.health),
    power = object(health.power),
    storage = object(health.storage);
  const values = {
    inputPresent: boolean(power.input_present),
    batteryV: numeric(power.battery_v),
    sdIoLost: boolean(storage.sd_io_lost),
    storageBlocked: boolean(object(storage.evq).storage_blocked),
    publishRefused: numeric(object(health.connectivity).publish_refused),
    clockSuspect: boolean(object(health.clock).suspect),
  };
  return Object.values(values).some((value) => value !== undefined) ? values : undefined;
}

// Sparse rows retain their original timestamps. In particular, a later trace
// cannot relabel an old heartbeat's health or replay its firmware/kit snapshot.
export function normalizeTelemetryRows(rows: readonly unknown[], now = new Date()): TelemetryBatch {
  const observations: TelemetryObservation[] = [];
  const invalidIdentities = new Set<string>(),
    invalidTimes = new Set<string>();
  for (const input of rows) {
    const row = object(input),
      payload = payloadOf(row),
      kind = eventKind(row, payload);
    if (!kind) continue;
    if (
      typeof row.catalog !== "string" ||
      (typeof row.row_id !== "string" && typeof row.row_id !== "number")
    )
      throw new Error("Invalid telemetry fixture key");
    const key = `${row.catalog}:${row.row_id}`;
    const observedAt = timestamp(row.observed_at, now);
    if (!observedAt) {
      invalidTimes.add(key);
      continue;
    }
    const catalog = text(row.catalog);
    if (!catalog || !["open_jii_prod", "open_jii_dev"].includes(catalog))
      throw new Error("Invalid telemetry row catalog");
    const add = (unitKind: TelemetryKind, rawId: unknown, measurement: boolean, rig = false) => {
      const canonicalId = identity(unitKind, rawId, rig);
      if (!canonicalId) {
        invalidIdentities.add(`${key}:${unitKind}:${String(rawId)}`);
        return undefined;
      }
      const observation: TelemetryObservation = {
        kind: unitKind,
        canonicalId,
        catalog,
        observedAt,
        lastSeenAt: measurement ? observedAt : null,
      };
      if (measurement) {
        const user = text(row.user_id),
          latitude = numeric(row.latitude),
          longitude = numeric(row.longitude);
        if (user) observation.lastUserId = user;
        if (latitude !== undefined && latitude >= -90 && latitude <= 90)
          observation.latitude = latitude;
        if (longitude !== undefined && longitude >= -180 && longitude <= 180)
          observation.longitude = longitude;
      }
      if (rig) observation.discoveryOnly = true;
      observations.push(observation);
      return observation;
    };
    if (kind === "rig") {
      add("ambit", row.device_id, false, true);
      continue;
    }
    if (kind === "multispeq") {
      add("multispeq", row.device_id, true);
      continue;
    }
    if (kind === "device") {
      const details = object(payload.identity),
        sensor = add("ambit", details.sensor_id, false);
      if (sensor) {
        sensor.sampleName = text(details.name);
        const firmware = text(details.firmware);
        if (firmware) {
          sensor.firmware = firmware;
          sensor.firmwareObservedAt = observedAt;
        }
      }
      continue;
    }
    const gateway = add("ambyte", row.device_id, kind === "measurement");
    if (kind === "measurement") {
      const sensor = add("ambit", measurementSensorId(payload), true);
      if (sensor) {
        sensor.sampleName = text(payload.device);
        const fault = boolean(object(payload.quality).fault);
        if (fault !== undefined) {
          sensor.qualityFault = fault;
          sensor.qualityObservedAt = observedAt;
        }
      }
      continue;
    }
    const health = object(payload.health),
      firmware = text(object(health.software).firmware);
    if (gateway) {
      if (firmware) {
        gateway.firmware = firmware;
        gateway.firmwareObservedAt = observedAt;
      }
      const values = healthOf(payload);
      if (values) {
        gateway.health = values;
        gateway.healthObservedAt = observedAt;
      }
    }
    if (Array.isArray(health.attached_sensors)) {
      const attachedSensorIds: string[] = [];
      let invalid = false;
      for (const rawSensor of health.attached_sensors) {
        const details = object(rawSensor),
          id = identity("ambit", details.sensor_id);
        if (!id) {
          invalidIdentities.add(`${key}:attachment:${String(details.sensor_id)}`);
          invalid = true;
          continue;
        }
        attachedSensorIds.push(id);
        const sensor = add("ambit", id, false);
        if (sensor) {
          sensor.sampleName = text(details.name);
          const sensorFirmware = text(details.firmware);
          if (sensorFirmware) {
            sensor.firmware = sensorFirmware;
            sensor.firmwareObservedAt = observedAt;
          }
        }
      }
      // A corrupt/positional member cannot manufacture a kit removal.
      if (gateway && !invalid) {
        gateway.attachedSensorIds = [...new Set(attachedSensorIds)].sort();
        gateway.attachmentsObservedAt = observedAt;
      }
    }
  }
  observations.sort(
    (a, b) =>
      a.observedAt.localeCompare(b.observedAt) ||
      a.catalog.localeCompare(b.catalog) ||
      a.canonicalId.localeCompare(b.canonicalId),
  );
  return {
    observations,
    daily: [],
    invalidIdentityCount: invalidIdentities.size,
    invalidTimestampCount: invalidTimes.size,
  };
}

// Frozen pre-fleet normalization/counting oracle for synthetic parity fixtures.
export function aggregateTelemetryMeasurements(
  rows: readonly unknown[],
  now = new Date(),
): TelemetryDailyCount[] {
  const acquisitions = new Map<
    string,
    { kind: TelemetryKind; canonicalId: string; catalog: string; time: string }
  >();
  for (const input of rows) {
    const row = object(input),
      payload = payloadOf(row),
      kind = eventKind(row, payload);
    if (kind !== "measurement" && kind !== "multispeq") continue;
    const time = timestamp(row.observed_at, now),
      catalog = text(row.catalog),
      rowId = text(row.row_id);
    if (!time || !catalog || !rowId) continue;
    const gateway = identity("ambyte", row.device_id);
    const measureId =
      typeof payload.measure_id === "number" && Number.isSafeInteger(payload.measure_id)
        ? String(payload.measure_id)
        : text(payload.measure_id);
    const stable =
      gateway && measureId && /^\d{1,38}$/.test(measureId)
        ? `${gateway}:${BigInt(measureId)}`
        : `row:${catalog}:${rowId}`;
    const units: [TelemetryKind, string | undefined][] =
      kind === "multispeq"
        ? [["multispeq", identity("multispeq", row.device_id)]]
        : [
            ["ambyte", gateway],
            ["ambit", identity("ambit", measurementSensorId(payload))],
          ];
    for (const [unitKind, id] of units) {
      if (!id) continue;
      const key = `${unitKind}:${id}:${stable}`,
        prior = acquisitions.get(key);
      acquisitions.set(key, {
        kind: unitKind,
        canonicalId: id,
        catalog: prior && prior.catalog < catalog ? prior.catalog : catalog,
        time: prior && prior.time < time ? prior.time : time,
      });
    }
  }
  const counts = new Map<string, TelemetryDailyCount>();
  for (const acquisition of acquisitions.values()) {
    const { kind, canonicalId, catalog, time } = acquisition,
      day = time.slice(0, 10),
      key = `${kind}:${canonicalId}:${catalog}:${day}`;
    const count = counts.get(key) ?? {
      kind,
      canonicalId,
      catalog,
      day,
      samples: 0,
    };
    count.samples++;
    counts.set(key, count);
  }
  return [...counts.values()].sort((a, b) =>
    `${a.day}:${a.kind}:${a.canonicalId}:${a.catalog}`.localeCompare(
      `${b.day}:${b.kind}:${b.canonicalId}:${b.catalog}`,
    ),
  );
}
