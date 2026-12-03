WITH captures AS (
    SELECT timestamp, device_battery, row_number() OVER (
      PARTITION BY experiment_id, coalesce(device_id, ''), client_id, id, timestamp
      ORDER BY processed_timestamp DESC
    ) AS capture_rank
    FROM battery_measurements
    WHERE true
  ), readings AS (
    SELECT timestamp,
      CASE WHEN device_battery BETWEEN -1.7976931348623157E308 AND 1.7976931348623157E308
        THEN device_battery END AS battery
    FROM captures
    WHERE capture_rank = 1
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
