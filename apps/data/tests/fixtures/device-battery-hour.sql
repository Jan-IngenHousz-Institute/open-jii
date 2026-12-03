WITH readings AS (
    SELECT timestamp,
      CASE WHEN device_battery BETWEEN -1.7976931348623157E308 AND 1.7976931348623157E308
        THEN device_battery END AS battery
    FROM battery_measurements
    WHERE true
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
