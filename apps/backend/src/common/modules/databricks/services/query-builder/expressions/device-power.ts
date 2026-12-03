/** Identifiers come from server configuration; values use bound parameters. */
export function devicePowerQuery(table: string, predicate: string): string {
  // Ambyte time.observed_utc is milliseconds; envelope timestamps have whole seconds.
  return `WITH candidates AS (
    SELECT timestamp, processed_timestamp, sample
    FROM ${table}
    WHERE ${predicate}
      AND sample LIKE '%ambyte.telemetry/1%'
  ), telemetry AS (
    SELECT timestamp, processed_timestamp, entry
    FROM candidates
    LATERAL VIEW explode(from_json(sample, 'ARRAY<STRING>')) entries AS entry
    WHERE get_json_object(entry, '$.schema') = 'ambyte.telemetry/1'
  ), readings AS (
    SELECT *, from_json(entry, 'time STRUCT<observed_utc: BIGINT>, health STRUCT<power: STRUCT<valid: BOOLEAN, battery_v: DOUBLE>>') AS decoded
    FROM telemetry
  ), dated AS (
    SELECT *, coalesce(timestamp_millis(CASE WHEN decoded.time.observed_utc BETWEEN 0 AND 253402300799999
      THEN decoded.time.observed_utc END), timestamp) AS captured_at, decoded.health.power AS power
    FROM readings
  ), summary AS (
    SELECT
      max_by(named_struct('at', captured_at, 'entry', entry), struct(captured_at, timestamp, processed_timestamp, entry)) AS latest,
      max_by(named_struct('at', captured_at, 'entry', entry), struct(captured_at, timestamp, processed_timestamp, entry))
        FILTER (WHERE power.valid = true AND power.battery_v > 0 AND power.battery_v <= 1.7976931348623157E308) AS last_valid
    FROM dated WHERE captured_at BETWEEN :from AND :to
  )
  SELECT latest.at AS latest_at, latest.entry AS latest_entry,
    last_valid.at AS last_valid_at, last_valid.entry AS last_valid_entry FROM summary`;
}

export function deviceBatteryQuery(
  silverTable: string,
  goldTable: string,
  experimentScope: string,
  bucket: "hour" | "day",
): string {
  // Match Measurements.key in serving_store/tables.py, including the DateTime64 limits.
  const earliest = "TIMESTAMP'1900-01-01 00:00:00Z'";
  const latest = "TIMESTAMP'2299-12-31 23:59:59.999999Z'";
  const timestamp = `least(greatest(timestamp, ${earliest}), ${latest})`;
  const capture = `struct(experiment_id, coalesce(device_id, ''), id, ${timestamp})`;
  const scope = `timestamp IS NOT NULL AND (:from <= ${earliest} OR timestamp >= :from)
      AND (:to >= ${latest} OR timestamp <= :to) AND (${experimentScope})`;
  const jsonOptions = "map('timestampFormat', 'yyyy-MM-dd HH:mm:ss.SSSSSS', 'timeZone', 'UTC')";
  const copyOrder =
    "commit_version DESC, processed_timestamp DESC NULLS LAST, client_id ASC NULLS LAST";
  // The live feed ranks gold's commits and hashes gold's fields. Silver keeps reports that gold has yet to process.
  return `WITH silver AS (
    SELECT ${capture} AS capture, ${timestamp} AS timestamp, client_id, device_battery, device_version,
      processed_timestamp, source._metadata.row_commit_version AS commit_version
    FROM ${silverTable} source WHERE ${scope}
  ), device_keys AS (
    SELECT DISTINCT capture FROM silver WHERE client_id = :thingName
  ), silver_copies AS (
    SELECT silver.*, row_number() OVER (
      PARTITION BY capture ORDER BY ${copyOrder},
        xxhash64(to_json(named_struct('_silver_version', device_version, '_silver_battery', device_battery), ${jsonOptions}))
    ) AS copy_rank, count(*) OVER (PARTITION BY capture) AS copies
    FROM silver LEFT SEMI JOIN device_keys USING (capture)
  ), gold AS (
    SELECT ${capture} AS capture, gold.client_id, gold.device_battery, gold.processed_timestamp,
      gold._metadata.row_commit_version AS commit_version, struct(gold.*) AS fields
    FROM ${goldTable} gold WHERE experiment_id IS NOT NULL AND ${scope}
  ), gold_copies AS (
    SELECT gold.*, rank() OVER (PARTITION BY capture ORDER BY ${copyOrder}) AS copy_rank,
      count(*) OVER (PARTITION BY capture ORDER BY ${copyOrder}
        RANGE BETWEEN CURRENT ROW AND CURRENT ROW) AS ties
    FROM gold LEFT SEMI JOIN (
      SELECT capture FROM silver_copies WHERE copy_rank = 1 AND copies > 1
    ) repeated USING (capture)
  ), gold_winners AS (
    SELECT capture, min_by(struct(client_id, device_battery),
      CASE WHEN ties > 1 THEN xxhash64(to_json(fields, ${jsonOptions})) ELSE 0L END) AS winner
    FROM gold_copies WHERE copy_rank = 1 GROUP BY capture
  ), captures AS (
    SELECT silver.timestamp,
      CASE WHEN gold.winner IS NULL THEN silver.client_id ELSE gold.winner.client_id END AS client_id,
      CASE WHEN gold.winner IS NULL THEN silver.device_battery ELSE gold.winner.device_battery END AS device_battery
    FROM silver_copies silver LEFT JOIN gold_winners gold USING (capture)
    WHERE silver.copy_rank = 1
  ), readings AS (
    SELECT timestamp,
      CASE WHEN device_battery BETWEEN -1.7976931348623157E308 AND 1.7976931348623157E308
        THEN device_battery END AS battery
    FROM captures
    WHERE client_id = :thingName AND timestamp BETWEEN :from AND :to
  ), buckets AS (
    SELECT date_trunc('${bucket}', timestamp) AS bucket_start,
      avg(battery) AS average_battery, count(*) AS sample_count, count(battery) AS reported_count,
      max_by(named_struct('at', timestamp, 'battery', battery), struct(timestamp, battery IS NOT NULL, coalesce(battery, 0D))) AS latest,
      max(CASE WHEN battery IS NOT NULL THEN timestamp END) AS last_reported_at
    FROM readings GROUP BY date_trunc('${bucket}', timestamp)
  )
  SELECT bucket_start, average_battery, sample_count, reported_count,
    latest.at AS latest_at, latest.battery AS latest_battery, last_reported_at
  FROM buckets ORDER BY bucket_start`;
}
