import { z } from "zod";

import { experimentId } from "../../../equipment/core/rules/source-links.ts";
import { canonicalSerial } from "../../../equipment/core/rules/unit-identity.ts";
import type {
  TelemetryBatch,
  TelemetryHealth,
  TelemetryObservation,
} from "../../core/models/telemetry.ts";
import type { FleetScope } from "../../core/rules/telemetry-config.ts";

const instant = z.preprocess(
  (value) => (value instanceof Date ? value.toISOString() : value),
  z.iso.datetime().transform((value) => new Date(value).toISOString()),
);
const day = z.preprocess(
  (value) => (value instanceof Date ? value.toISOString().slice(0, 10) : value),
  z.iso.date(),
);
const integer = z.preprocess(
  (value) =>
    typeof value === "bigint" || (typeof value === "string" && /^\d+$/.test(value))
      ? Number(value)
      : value,
  z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
);
const metadata = z.object({
  contract_version: z.literal(1),
  refresh_id: z.string().min(1).max(200),
  refreshed_at: instant,
  window_start: day,
});
const refreshSchema = metadata.extend({
  source_watermark: instant.nullable(),
  devices_count: integer,
  device_status_count: integer,
  refresh_interval_minutes: integer.refine((value) => value > 0 && value <= 1440),
});
export type FleetRefresh = z.infer<typeof refreshSchema>;
export class TelemetrySourceError extends Error {
  readonly code: "stale" | "missing" | "mixed" | "invalid" | "oversized";
  readonly refresh?: FleetRefresh;
  readonly staleMinutes?: number;

  constructor(code: TelemetrySourceError["code"], refresh?: FleetRefresh, staleMinutes?: number) {
    super(`Fleet source ${code}; recorded activity is retained`);
    this.code = code;
    this.refresh = refresh;
    this.staleMinutes = staleMinutes;
    this.name = "TelemetrySourceError";
  }
}

export function readFleetRefresh(value: unknown, now: Date, staleMinutes?: number): FleetRefresh {
  if (!Array.isArray(value) || value.length !== 1) throw new TelemetrySourceError("missing");
  const parsed = refreshSchema.safeParse(value[0]);
  if (!parsed.success) throw new TelemetrySourceError("invalid");
  const refresh = parsed.data;
  const age = now.getTime() - Date.parse(refresh.refreshed_at);
  const threshold = staleMinutes ?? refresh.refresh_interval_minutes * 3;
  const start = new Date(refresh.refreshed_at);
  start.setUTCHours(0, 0, 0, 0);
  start.setUTCDate(start.getUTCDate() - 90);
  if (
    !Number.isFinite(age) ||
    age < -300_000 ||
    refresh.window_start > start.toISOString().slice(0, 10) ||
    (refresh.source_watermark &&
      Date.parse(refresh.source_watermark) > Date.parse(refresh.refreshed_at) + 300_000)
  )
    throw new TelemetrySourceError("invalid");
  if (age > threshold * 60_000) throw new TelemetrySourceError("stale", refresh, threshold);
  return refresh;
}
export function sameFleetRefresh(a: FleetRefresh, b: FleetRefresh) {
  return JSON.stringify(a) === JSON.stringify(b);
}
const kind = z.enum(["ambyte", "ambit", "multispeq"]);
const catalog = z.enum(["open_jii_prod", "open_jii_dev"]);
const identity = z.object({ kind, canonical_id: z.string() }).refine((value) => {
  try {
    return (
      canonicalSerial(value.kind, value.canonical_id) === value.canonical_id &&
      !/^(00:)+00$|^(FF:)+FF$/i.test(value.canonical_id)
    );
  } catch {
    return false;
  }
});
const selection = z.object({
  catalog_scope: z.enum(["prod", "dev", "combined"]),
  window_days: z.union([z.literal(2), z.literal(90)]),
});
const health = z.object({
  input_present: z.boolean().nullable().optional(),
  battery_v: z.number().finite().nullable().optional(),
  sd_io_lost: z.boolean().nullable().optional(),
  storage_blocked: z.boolean().nullable().optional(),
  publish_refused: z.number().finite().nullable().optional(),
  clock_suspect: z.boolean().nullable().optional(),
});
const observation = z.object({
  ordinal: integer,
  catalog,
  experiment_id: z.unknown().transform(experimentId).optional(),
  observed_at: instant,
  last_seen_at: instant.nullable().optional(),
  sample_name: z.string().nullable().optional(),
  firmware: z.string().nullable().optional(),
  firmware_observed_at: instant.nullable().optional(),
  last_user_id: z.string().nullable().optional(),
  latitude: z.number().min(-90).max(90).nullable().optional(),
  longitude: z.number().min(-180).max(180).nullable().optional(),
  health: health.nullable().optional(),
  health_observed_at: instant.nullable().optional(),
  attached_sensor_ids: z.array(z.string()).nullable().optional(),
  attachments_observed_at: instant.nullable().optional(),
  quality_fault: z.boolean().nullable().optional(),
  quality_observed_at: instant.nullable().optional(),
  discovery_only: z.boolean().nullable().optional(),
});
function array<T extends z.ZodType>(schema: T) {
  return z.preprocess((value) => {
    if (typeof value !== "string") return value;
    try {
      const parsed: unknown = JSON.parse(value);
      return parsed;
    } catch {
      return undefined;
    }
  }, z.array(schema));
}
const projection = metadata.extend({
  valid_key: z.boolean().nullish(),
  omitted_rows: integer.nullish(),
});
const deviceSchema = projection.extend({
  kind,
  canonical_id: z.string(),
  observations: array(observation),
  scope_facts: array(
    selection.extend({
      first_seen_at: instant,
      last_observed_at: instant,
      last_catalog: z.unknown().optional(),
      last_experiment_id: z.unknown().transform(experimentId).optional(),
    }),
  ),
});
const dailySchema = projection.extend({
  kind,
  canonical_id: z.string(),
  day,
  scope_counts: array(
    selection.extend({
      samples: integer,
      counts_by_catalog: z.array(z.object({ catalog, samples: integer })),
    }),
  ),
});
const selectedCatalog = (scope: FleetScope, value: string) =>
  scope === "combined" || value === `open_jii_${scope}`;
const pick = <T extends z.infer<typeof selection>>(
  values: T[],
  scope: FleetScope,
  days: 2 | 90,
) => {
  if (new Set(values.map((v) => `${v.catalog_scope}:${v.window_days}`)).size !== values.length)
    throw new TelemetrySourceError("invalid");
  return values.find((value) => value.catalog_scope === scope && value.window_days === days);
};

// Warehouse summaries account for unselected rows in the whole-table marker counts.
// Filtering a combined daily attribution cannot reconstruct prod/dev acquisition sets.
export function adaptFleetTables(
  devices: unknown,
  daily: unknown,
  marker: unknown,
  windowDays: 2 | 90,
  scope: FleetScope,
  now = new Date(),
  staleMinutes?: number,
): TelemetryBatch {
  if (windowDays !== 2 && windowDays !== 90) throw new Error("Invalid telemetry window");
  const refresh = readFleetRefresh(marker, now, staleMinutes);
  let cutoff: string | undefined;
  const checkRows = <T extends { kind: string; canonical_id: string }>(
    value: unknown,
    schema: z.ZodType<T>,
    count: number,
  ): T[] => {
    if (!Array.isArray(value)) throw new TelemetrySourceError("invalid");
    const rows: T[] = [];
    let accounted = 0;
    let invalidKey = false;
    for (const input of value) {
      const parsed = projection.safeParse(input);
      if (!parsed.success) throw new TelemetrySourceError("invalid");
      const row = parsed.data;
      if (
        row.valid_key === null ||
        row.refresh_id !== refresh.refresh_id ||
        Date.parse(row.refreshed_at) > Date.parse(refresh.refreshed_at) ||
        (cutoff !== undefined && row.refreshed_at !== cutoff) ||
        row.window_start !== refresh.window_start
      )
        throw new TelemetrySourceError("mixed");
      cutoff = row.refreshed_at;
      const start = new Date(cutoff);
      start.setUTCHours(0, 0, 0, 0);
      start.setUTCDate(start.getUTCDate() - 90);
      if (start.toISOString().slice(0, 10) !== refresh.window_start)
        throw new TelemetrySourceError("invalid");
      invalidKey ||= row.valid_key === false;
      if (row.omitted_rows != null) {
        if (row.valid_key === undefined || row.omitted_rows === 0)
          throw new TelemetrySourceError("invalid");
        accounted += row.omitted_rows;
      } else {
        const payload = schema.safeParse(input);
        if (!payload.success || !identity.safeParse(payload.data).success)
          throw new TelemetrySourceError("invalid");
        rows.push(payload.data);
        accounted++;
      }
    }
    if (accounted !== count) throw new TelemetrySourceError("mixed");
    if (invalidKey) throw new TelemetrySourceError("invalid");
    return rows;
  };
  const deviceRows = checkRows(devices, deviceSchema, refresh.devices_count);
  const dailyRows = checkRows(daily, dailySchema, refresh.device_status_count);
  if (refresh.devices_count > 20000 || refresh.device_status_count > 50000)
    throw new TelemetrySourceError("oversized");
  const lower = new Date(`${refresh.window_start}T00:00:00.000Z`);
  lower.setUTCDate(lower.getUTCDate() + 90 - windowDays);
  const upper = Date.parse(cutoff ?? refresh.refreshed_at) + 300_000;
  const entries: { value: TelemetryObservation; ordinal: number }[] = [];
  const deviceKeys = new Set<string>();
  for (const row of deviceRows) {
    const key = `${row.kind}:${row.canonical_id}`;
    if (deviceKeys.has(key)) throw new TelemetrySourceError("invalid");
    deviceKeys.add(key);
    const facts = pick(row.scope_facts, scope, windowDays);
    const ordinals = new Set<number>();
    for (const input of row.observations) {
      if (ordinals.has(input.ordinal)) throw new TelemetrySourceError("invalid");
      ordinals.add(input.ordinal);
      if (!selectedCatalog(scope, input.catalog) || Date.parse(input.observed_at) < lower.getTime())
        continue;
      if (
        !facts ||
        Date.parse(input.observed_at) > upper ||
        input.observed_at < facts.first_seen_at ||
        input.observed_at > facts.last_observed_at
      )
        throw new TelemetrySourceError("invalid");
      const value: TelemetryObservation = {
        kind: row.kind,
        canonicalId: row.canonical_id,
        catalog: input.catalog,
        observedAt: input.observed_at,
        firstSeenAt: facts.first_seen_at,
        lastSeenAt: input.last_seen_at ?? null,
      };
      if (input.experiment_id !== undefined) value.experimentId = input.experiment_id;
      // A scoped summary cannot establish provenance for a different event.
      if (
        facts.last_catalog === input.catalog &&
        facts.last_observed_at === input.observed_at &&
        facts.last_experiment_id !== undefined
      )
        value.lastExperimentId = facts.last_experiment_id;
      const fields = {
        sampleName: input.sample_name,
        firmware: input.firmware,
        firmwareObservedAt: input.firmware_observed_at,
        lastUserId: input.last_user_id,
        latitude: input.latitude,
        longitude: input.longitude,
        healthObservedAt: input.health_observed_at,
        attachmentsObservedAt: input.attachments_observed_at,
        qualityFault: input.quality_fault,
        qualityObservedAt: input.quality_observed_at,
        discoveryOnly: input.discovery_only,
      };
      for (const [name, field] of Object.entries(fields))
        if (field != null) Object.assign(value, { [name]: field });
      if (input.attached_sensor_ids) {
        if (
          input.attached_sensor_ids.some(
            (id) => !identity.safeParse({ kind: "ambit", canonical_id: id }).success,
          )
        )
          throw new TelemetrySourceError("invalid");
        value.attachedSensorIds = input.attached_sensor_ids;
      }
      if (input.health) {
        const mapped: TelemetryHealth = {};
        const fields = {
          inputPresent: input.health.input_present,
          batteryV: input.health.battery_v,
          sdIoLost: input.health.sd_io_lost,
          storageBlocked: input.health.storage_blocked,
          publishRefused: input.health.publish_refused,
          clockSuspect: input.health.clock_suspect,
        };
        for (const [name, field] of Object.entries(fields))
          if (field != null) Object.assign(mapped, { [name]: field });
        if (Object.keys(mapped).length) value.health = mapped;
      }
      entries.push({ value, ordinal: input.ordinal });
    }
  }
  entries.sort(
    (a, b) =>
      a.value.observedAt.localeCompare(b.value.observedAt) ||
      a.value.catalog.localeCompare(b.value.catalog) ||
      a.value.canonicalId.localeCompare(b.value.canonicalId) ||
      a.ordinal - b.ordinal,
  );
  if (entries.length > 20000) throw new TelemetrySourceError("oversized");
  const counts: TelemetryBatch["daily"] = [];
  const dailyKeys = new Set<string>();
  for (const row of dailyRows) {
    const key = `${row.kind}:${row.canonical_id}:${row.day}`;
    if (
      dailyKeys.has(key) ||
      (row.valid_key !== true && !deviceKeys.has(`${row.kind}:${row.canonical_id}`))
    )
      throw new TelemetrySourceError("invalid");
    dailyKeys.add(key);
    const fact = pick(row.scope_counts, scope, windowDays);
    if (!fact) continue;
    if (
      row.day < lower.toISOString().slice(0, 10) ||
      row.day > new Date(upper).toISOString().slice(0, 10) ||
      new Set(fact.counts_by_catalog.map((count) => count.catalog)).size !==
        fact.counts_by_catalog.length ||
      fact.counts_by_catalog.reduce((sum, count) => sum + count.samples, 0) !== fact.samples
    )
      throw new TelemetrySourceError("invalid");
    for (const count of fact.counts_by_catalog) {
      if (!selectedCatalog(scope, count.catalog)) throw new TelemetrySourceError("invalid");
      if (count.samples > 0)
        counts.push({
          kind: row.kind,
          canonicalId: row.canonical_id,
          day: row.day,
          catalog: count.catalog,
          samples: count.samples,
        });
    }
  }
  if (counts.length > 50000) throw new TelemetrySourceError("oversized");
  return {
    observations: entries.map((entry) => entry.value),
    daily: counts,
    sourceRefresh: {
      refreshedAt: refresh.refreshed_at,
      ...(cutoff ? { cutoff } : {}),
      sourceWatermark: refresh.source_watermark,
      staleAfterMinutes: staleMinutes ?? refresh.refresh_interval_minutes * 3,
    },
  };
}
