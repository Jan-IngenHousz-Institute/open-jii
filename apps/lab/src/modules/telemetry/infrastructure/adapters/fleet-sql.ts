import type { FleetScope } from "../../core/rules/telemetry-config.ts";

// Fixed shared-fleet identifiers only. Raw catalog access belongs to the platform.
export const fleetSource = "jii_data_platform.fleet";
export const telemetryRowLimits = {
  devices: 20_000,
  daily: 50_000,
  refresh: 1,
} as const;

export function refreshSql() {
  return `SELECT contract_version, refresh_id, refreshed_at, window_start,
 source_watermark, devices_count, device_status_count, refresh_interval_minutes
FROM ${fleetSource}.refresh_status LIMIT 2`;
}

function selectedFacts(scope: FleetScope, days: 2 | 90) {
  if (!["prod", "dev", "combined"].includes(scope) || (days !== 2 && days !== 90))
    throw new Error("Invalid fleet selection");
  return `f -> f.catalog_scope = '${scope}' AND f.window_days = ${days}`;
}

function validSelections(column: "scope_facts" | "scope_counts") {
  return `coalesce(size(array_distinct(transform(${column}, f -> struct(f.catalog_scope, f.window_days)))) = size(${column})
   AND forall(${column}, f -> coalesce(f.catalog_scope IN ('prod','dev','combined') AND f.window_days IN (2,90), false)), false)`;
}

const metadata = "contract_version, refresh_id, refreshed_at, window_start";
const validIdentity = `coalesce(CASE
 WHEN kind IN ('ambit', 'ambyte') THEN canonical_id RLIKE '^[0-9A-F]{2}(:[0-9A-F]{2}){5}$'
 WHEN kind = 'multispeq' THEN canonical_id RLIKE '^[0-9a-f]{2}(:[0-9a-f]{2}){3}$'
 ELSE false END AND NOT (upper(canonical_id) RLIKE '^(00(:00)+|FF(:FF)+)$'), false)`;

// Omitted rows carry only a count per generation. A duplicate, malformed or orphaned
// key must still fail validation, even when its payload is outside this selection.
function projectedSql(table: "devices" | "daily", scoped: string) {
  const daily = table === "daily";
  const arrays = daily ? ["scope_counts"] : ["observations", "scope_facts"];
  const day = daily ? "day, " : "";
  const omit = arrays.map((column) => `size(${column}) = 0`).join(" AND ");
  return `WITH scoped AS (${scoped}),
 classified AS (SELECT *, coalesce(${omit}, false) AS omitted FROM scoped)
SELECT ${metadata}, kind, canonical_id, ${day}${arrays.map((name) => `to_json(${name}) AS ${name}`).join(", ")},
 valid_key, CAST(NULL AS BIGINT) AS omitted_rows FROM classified WHERE NOT omitted
UNION ALL
SELECT ${metadata}, NULL AS kind, NULL AS canonical_id,
 ${daily ? "NULL AS day, " : ""}${arrays.map((column) => `NULL AS ${column}`).join(", ")},
 CASE WHEN count(valid_key) = count(*) THEN every(valid_key) END AS valid_key, count(*) AS omitted_rows
FROM classified WHERE omitted GROUP BY ${metadata}
ORDER BY ${day}kind, canonical_id
LIMIT ${telemetryRowLimits[table] + 1}`;
}

export function devicesSql(scope: FleetScope, days: 2 | 90) {
  const selection = selectedFacts(scope, days);
  const catalog = scope === "combined" ? "true" : `o.catalog = 'open_jii_${scope}'`;
  const observationFields = [
    "ordinal",
    "catalog",
    "observed_at",
    "last_seen_at",
    "sample_name",
    "firmware",
    "firmware_observed_at",
    "last_user_id",
    "latitude",
    "longitude",
    "experiment_id",
    "health_observed_at",
    "attached_sensor_ids",
    "attachments_observed_at",
    "quality_fault",
    "quality_observed_at",
    "discovery_only",
  ];
  const fields = observationFields.map((field) => `'${field}', o.${field}`).join(", ");
  const scoped = `SELECT ${metadata}, kind, canonical_id,
 ${validIdentity} AND count(*) OVER (PARTITION BY kind, canonical_id) = 1
 AND coalesce(size(array_distinct(transform(observations, o -> o.ordinal))) = size(observations)
   AND forall(observations, o -> o.ordinal IS NOT NULL AND o.observed_at IS NOT NULL
     AND coalesce(o.catalog IN ('open_jii_prod', 'open_jii_dev'), false)), false)
 AND ${validSelections("scope_facts")} AS valid_key,
 transform(filter(observations, o -> ${catalog} AND
   o.observed_at >= CAST(date_add(window_start, ${90 - days}) AS TIMESTAMP)),
   o -> named_struct(${fields},
     'health', IF(o.health IS NULL, NULL, named_struct('input_present', o.health.input_present, 'battery_v', o.health.battery_v,
       'sd_io_lost', o.health.sd_io_lost, 'storage_blocked', o.health.storage_blocked,
       'publish_refused', o.health.publish_refused, 'clock_suspect', o.health.clock_suspect))
   )) AS observations,
 transform(filter(scope_facts, ${selection}), f -> named_struct(
   'catalog_scope', f.catalog_scope, 'window_days', f.window_days, 'first_seen_at', f.first_seen_at,
   'last_observed_at', f.last_observed_at, 'last_catalog', f.last_catalog,
   'last_experiment_id', f.last_experiment_id)) AS scope_facts
FROM ${fleetSource}.devices`;
  return projectedSql("devices", scoped);
}

export function dailySql(scope: FleetScope, days: 2 | 90, expectedDevices: number) {
  if (!Number.isSafeInteger(expectedDevices) || expectedDevices < 0)
    throw new Error("Invalid fleet device count");
  const selection = selectedFacts(scope, days);
  // The device view can advance between the two entity reads, before the marker changes.
  // A null proof asks the adapter to retry that generation instead of reporting an orphan.
  const scoped = `SELECT ${metadata}, kind, canonical_id, day,
 CASE WHEN inventory.total = ${expectedDevices} AND (inventory.total = 0 OR
   (inventory.first_generation <=> struct(${metadata}) AND inventory.last_generation <=> struct(${metadata})))
 THEN ${validIdentity} AND day IS NOT NULL AND ${validSelections("scope_counts")}
 AND count(*) OVER (PARTITION BY kind, canonical_id, day) = 1
 AND EXISTS (SELECT 1 FROM ${fleetSource}.devices d WHERE d.kind = s.kind
   AND d.canonical_id = s.canonical_id) END AS valid_key,
 transform(filter(scope_counts, ${selection}), f -> named_struct(
   'catalog_scope', f.catalog_scope, 'window_days', f.window_days, 'samples', f.samples,
   'counts_by_catalog', transform(f.counts_by_catalog, c -> named_struct(
     'catalog', c.catalog, 'samples', c.samples)))) AS scope_counts
FROM ${fleetSource}.device_status s CROSS JOIN (
 SELECT count(*) AS total, min(struct(${metadata})) AS first_generation,
 max(struct(${metadata})) AS last_generation FROM ${fleetSource}.devices
) inventory`;
  return projectedSql("daily", scoped);
}
