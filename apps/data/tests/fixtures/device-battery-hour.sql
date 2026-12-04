WITH silver AS (
    SELECT struct(experiment_id, coalesce(device_id, ''), id, least(greatest(timestamp, TIMESTAMP'1900-01-01 00:00:00Z'), TIMESTAMP'2299-12-31 23:59:59.999999Z')) AS capture, least(greatest(timestamp, TIMESTAMP'1900-01-01 00:00:00Z'), TIMESTAMP'2299-12-31 23:59:59.999999Z') AS timestamp, client_id, device_battery, device_version,
      processed_timestamp, source._metadata.row_commit_version AS commit_version
    FROM battery_measurements source WHERE timestamp IS NOT NULL AND (:from <= TIMESTAMP'1900-01-01 00:00:00Z' OR timestamp >= :from)
      AND (:to >= TIMESTAMP'2299-12-31 23:59:59.999999Z' OR timestamp <= :to) AND (true)
  ), device_keys AS (
    SELECT DISTINCT capture FROM silver WHERE client_id = :thingName
  ), silver_copies AS (
    SELECT silver.*, row_number() OVER (
      PARTITION BY capture ORDER BY commit_version DESC, processed_timestamp DESC NULLS LAST, client_id ASC NULLS LAST,
        xxhash64(to_json(named_struct('_silver_version', device_version, '_silver_battery', device_battery), map('timestampFormat', 'yyyy-MM-dd HH:mm:ss.SSSSSS', 'timeZone', 'UTC')))
    ) AS copy_rank, count(*) OVER (PARTITION BY capture) AS copies
    FROM silver LEFT SEMI JOIN device_keys USING (capture)
  ), gold AS (
    SELECT struct(experiment_id, coalesce(device_id, ''), id, least(greatest(timestamp, TIMESTAMP'1900-01-01 00:00:00Z'), TIMESTAMP'2299-12-31 23:59:59.999999Z')) AS capture, gold.client_id, gold.device_battery, gold.processed_timestamp,
      gold._metadata.row_commit_version AS commit_version, struct(gold.*) AS fields
    FROM gold_measurements gold WHERE experiment_id IS NOT NULL AND timestamp IS NOT NULL AND (:from <= TIMESTAMP'1900-01-01 00:00:00Z' OR timestamp >= :from)
      AND (:to >= TIMESTAMP'2299-12-31 23:59:59.999999Z' OR timestamp <= :to) AND (true)
  ), gold_copies AS (
    SELECT gold.*, rank() OVER (PARTITION BY capture ORDER BY commit_version DESC, processed_timestamp DESC NULLS LAST, client_id ASC NULLS LAST) AS copy_rank,
      count(*) OVER (PARTITION BY capture ORDER BY commit_version DESC, processed_timestamp DESC NULLS LAST, client_id ASC NULLS LAST
        RANGE BETWEEN CURRENT ROW AND CURRENT ROW) AS ties
    FROM gold LEFT SEMI JOIN (
      SELECT capture FROM silver_copies WHERE copy_rank = 1 AND copies > 1
    ) repeated USING (capture)
  ), gold_winners AS (
    SELECT capture, min_by(struct(client_id, device_battery),
      CASE WHEN ties > 1 THEN xxhash64(to_json(fields, map('timestampFormat', 'yyyy-MM-dd HH:mm:ss.SSSSSS', 'timeZone', 'UTC'))) ELSE 0L END) AS winner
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
    SELECT date_trunc('hour', timestamp) AS bucket_start,
      avg(battery) AS average_battery, count(*) AS sample_count, count(battery) AS reported_count,
      max_by(named_struct('at', timestamp, 'battery', battery), struct(timestamp, battery IS NOT NULL, coalesce(battery, 0D))) AS latest,
      max(CASE WHEN battery IS NOT NULL THEN timestamp END) AS last_reported_at
    FROM readings GROUP BY date_trunc('hour', timestamp)
  )
  SELECT bucket_start, average_battery, sample_count, reported_count,
    latest.at AS latest_at, latest.battery AS latest_battery, last_reported_at
  FROM buckets ORDER BY bucket_start
