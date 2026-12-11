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
for the experiment and the values it filters or sorts by. To run one again, put those values back
and first run `USE store`, `SET prefer_column_name_to_alias = 1`,
`SET do_not_merge_across_partitions_select_final = 1` and
`SET use_skip_indexes_if_final_exact_mode = 1`, as the backend's client does. Without the last two
the plan is not the backend's: the first makes FINAL merge each month separately, the second
decides which granules a skip index keeps under FINAL.
The backend logs which experiment and table each page read was for. In CloudWatch Logs Insights,
on `/aws/ecs/backend-service-<env>`:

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

A device page gives the store 5 seconds in all, its readiness check included. A store read that
fails, or is still running then, is stopped on the store, and the whole request is read again from
the warehouse. Nothing carries over from one request to the next, so while the store is down or
hangs, every device page request waits up to 5 seconds before the warehouse answers. The warehouse
runs the device's experiments first and the page's reads after them, and the request ends in a 504
when they need more than the rest of the 60 seconds CloudFront and the load balancer give it, as
when a stopped warehouse must start first. A Postgres failure does not send a request to the
warehouse: it is returned as soon as it arrives, except on Overview, which answers 200 with
`pipelineUnavailable: true` and marks the last activity unavailable. Each request picks its source
on its own, so while the store fails, a page whose tabs or cards make several requests can show the
store's answer beside the warehouse's. Each request read again logs once, a failed readiness check
included, while a store not yet loaded logs nothing:

```text
fields @timestamp, msg, errorCode
| filter msg like /answering the device page from the warehouse/
| sort @timestamp desc
| limit 20
```

An experiment's Devices tab and device chart, the devices overview and a device group's dashboard
read the same way and log the same lines.

## Likely causes, most common first

- **A page sorted by a contributor's or a device's name on a large experiment.** The store ranks
  every row of the experiment; measured locally, that took about a second for 20 million rows.
- **A filter, sort or value list on a payload field of a large macro or upload table,** which reads
  that field from every row of the table. Two reads still take the whole payload of every row: a
  page filtered on a payload field and on a metadata sheet's field at once, since the sheet join
  carries every column, and a filter that needs a decimal field's exact value, such as `not_in`,
  which parses the payload's text to keep the decimal's precision.
- **Overviews open on a large experiment that is receiving measurements.** Each visible overview
  asks once a minute. Each task counts the experiment's last 60 days at most twice a minute, failed
  counts included, while it still holds the experiment among the thousand it keeps, a read of
  `experiment_measurements` grouped by date; measured locally, one took about a second for 42
  million rows. A request between counts reads the experiment's change mark,
  or nothing within half a minute of a count.
- **A chart's raw series on a large experiment.** A sorted series is one statement, with its
  filters in `PREWHERE`, only when it shows, filters and sorts only columns the table stores, every
  filter is safe to apply before FINAL (a sorting-key column; a device, macro, macro file or upload
  table only by `equals` or `in` to text other than ''), and at least one filter is neither the
  read's own scope, matched as the same text, nor on the key its sort already walks. So `in` with
  the one macro a chart reads still counts, though it drops no rows. Any other sorted series finds its keys first and reads
  the table twice; its statement shows `IN (SELECT`, which is not a fault. On dev on 30 November
  2026, one device of a 37.8 million row experiment took 0.45 to 0.54 s sorted by capture time. A
  key filter that keeps most of the experiment is slower as one statement when the series shows
  many columns: 1.6 to 2.1 times with 11 columns, measured locally.
- **The count of a series cut at its ceiling,** a second statement that passes over the
  experiment: 0.46 to 0.83 s in the same measurement.
- **A window of `processed_timestamp` on rows processed out of capture order.** The
  `processed_times` index keeps each granule whose lowest to highest stored processed time meets the
  window, a range that rows processed again widen once merged among older ones, and FINAL then adds
  back granules whose keys overlap those kept. `EXPLAIN indexes = 1` in front of the read gives what
  FINAL reads under `PrimaryKeyExpand`. `Skip` gives `Parts` and `Granules` for every part read
  together: `Parts: n/n` means no whole part was skipped, and `Granules: n/n` that no granule was.
  Parts the index is not yet built for (`serving-store-reload`) pass all their granules, and so do
  built parts that lie inside the window, so the figures alone do not show whether older parts are
  built.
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
