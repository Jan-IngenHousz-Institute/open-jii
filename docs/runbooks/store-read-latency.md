# store-read-latency

**For ten minutes, the slowest twentieth of the backend's reads of the serving store took over a
second, or failed.** A timer on the store's instance measures it once a minute, from the query log,
over the reads the backend's user (`openjii_reader`) made in the last five minutes. That user may not
use more than 4 GiB or 30 seconds on one query, or 6 GiB across its queries, so a read past any of
them fails instead. A failed read counts as 30 seconds, so failures alone can fire this, and
`StoreReadFailures` says how many there were.

If they are failures, the query log names them:

```sql
SELECT exception_code, count() AS reads, any(exception) AS example
FROM system.query_log
WHERE user = 'openjii_reader' AND type != 'QueryFinish' AND type != 'QueryStart'
  AND event_time > now() - INTERVAL 1 HOUR
GROUP BY exception_code
ORDER BY reads DESC;
```

Code 159 is the 30-second limit and 241 a memory cap; both point at a slow read shape below.

## Find the slow reads

The timer's own user sees only the reads' timings. Their text needs the admin: connect as
`store-memory` describes, then group the last hour's reads by their shape:

```sql
SELECT normalized_query_hash, count() AS reads, round(quantile(0.95)(query_duration_ms)) AS p95_ms,
  formatReadableSize(max(memory_usage)) AS memory, any(query) AS example
FROM system.query_log
WHERE user = 'openjii_reader' AND type = 'QueryFinish' AND event_time > now() - INTERVAL 1 HOUR
GROUP BY normalized_query_hash
ORDER BY p95_ms DESC
LIMIT 10;
```

The store masks every string value in its logs, so the example shows the read's shape with `'***'`
for the experiment and the values it filters or sorts by. The backend logs which experiment and
table each page read was for. In CloudWatch Logs Insights, on `/aws/ecs/backend-service-<env>`:

```text
fields @timestamp, experimentId, tableName, mode, totalMs
| filter msg = "Experiment data read" and source = "store"
| sort totalMs desc
| limit 20
```

A device page reads through the `device_*` views instead (`device_measurements`,
`device_experiment_ids`, `device_newest_measurements`, `device_lifecycle_events`,
`device_last_activity` and `device_events_reloaded`), so its shapes name those, with the device
masked. The backend logs each device page request with its device:

```text
fields @timestamp, operation, deviceId
| filter source = "store" and ispresent(deviceId)
| sort @timestamp desc
| limit 20
```

## Likely causes, most common first

- **A page sorted by a contributor's or a device's name on a large experiment.** The store ranks
  every row of the experiment; measured locally, that took about a second for 20 million rows.
- **A filter or sort on a payload field,** which reads the JSON column of every row in the
  experiment.
- **A chart's raw series on a large experiment.** A sorted series of the table's own columns is
  one statement when every filter it has is on the table's sorting key, which `store-tables.ts`
  lists: the capture time or the row id on `measurements`, the capture time or `raw_id` on
  `macro_results`, the upload time or the row id on `uploads`, and a device, a macro, a macro's
  file or an upload table matched by `equals` or `in` to text other than '' (copies of a row may
  hold null in one and '' in another there). A filter on the capture time alone, or on the upload
  time on `uploads`, does not count for a series sorted by that time, since the rows of an
  experiment, of one macro or of one upload table lie in that order. Those filters are its
  `PREWHERE`, so FINAL merges only the rows they keep. Filtered to one device it still reads
  `device_id` for every row of the experiment, because the sorting key does not lead with the
  device. Measured on dev on 30 November 2026, one device of an experiment of 37.8 million rows,
  alone on the instance: 0.45 to 0.54 s sorted by capture time, 1.4 to 1.8 s sorted by processed
  time. Every other sorted series finds its rows' keys first and reads the table twice, and its
  shape shows the key in `IN (SELECT`, such as `IN (SELECT timestamp, id, ifNull(device_id, '')`
  on `measurements`: a payload field, a sheet's field, a second table, flagged rows, a filter
  outside the key, or no key filter that counts. As one statement, FINAL reads every shown column
  of each row before the page's last, which a descending sort or a filter that keeps few rows
  takes to the experiment's end; measured locally with 11 columns, those reads took up to three
  times as long. A key filter that keeps most of the experiment, such as a device holding nearly
  every row or a row id filter that leaves out few rows, still reads that way when sorted by
  capture time. Measured locally with 11 columns, it took 1.6 to 2.1 times as long sorted
  ascending, the only direction the web sends, and 2.2 to 3.0 times sorted descending, which only
  the API sends. A device holding 5 % of the rows took 1.1 to 1.2 times as long in either
  direction once the parts were merged. So did one macro's whole time range sorted by another
  column, and a descending series filtered again by the macro or upload table it already reads:
  1.25 to 1.4 times with wide columns. With 2 columns none of these reads was slower beyond
  measurement noise. An unsorted series is one statement.
- **The count of a series cut at its ceiling.** Only a series that passes the ceiling is counted,
  in a second statement after its rows, which is a pass over the experiment: 0.46 to 0.83 s in the
  same measurement.
- **A window of `processed_timestamp` on rows processed out of capture order.** The
  `processed_times` index skips a granule only when all of its processed times lie outside the
  window. Where processed times follow capture times, a narrow window skips most granules; where
  they scatter, as after part of an experiment is processed again, every granule's range spans
  the window and the read is a pass over the experiment. Measured locally with one row in ten
  given a processed time anywhere in six months, a one-hour window kept all 746 granules; with
  processed times following capture times it kept 8 of 129. A window holding most of the
  experiment reads what it holds either way. `EXPLAIN indexes = 1` in front of the read shows what
  the index kept.
- **A device page for a device with many rows in its window.** Its measurement reads
  (`device_measurements`, `device_newest_measurements`, `device_last_activity` and
  `device_experiment_ids`) take the device's rows from `measurements_by_device` alone, where the
  writer marks a copy that another client's copy replaced once its chunk lands, and the newest rows
  then read their payloads from `measurements` by key. Its sessions read `device_lifecycle_events`,
  which reads `device_events` alone. Measured locally at 2 threads over a month, a read took 13 to
  19 ms for a device with 100,000 rows spread through an experiment of 6 million, and 6 to 22 ms for
  1,000 rows spread through 24.6 million.
- **The store busy with something else,** such as a reload or large merges (`system.merges`), when
  every shape is slow at once. `store-memory` covers memory.
- **The data outgrew the instance,** when nothing stands out and reads slow down as the data grows.
  `store-memory` says how to raise the instance type.

## Closing

Name the read shape and its cause, or note that the data outgrew the instance.
