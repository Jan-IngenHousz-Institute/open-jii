# Databricks notebook source
# DBTITLE 1,Platform Heartbeat Export
# Exports lakehouse observability and usage signals for the platform heartbeat.
#
# Writes one NDJSON object per run to the heartbeat S3 location. An S3 event
# invokes the metrics-forwarder Lambda, which turns "metric" lines into
# CloudWatch datapoints; "detail" roster lines stay in the file for the
# openjii-triage skill and whoever is holding an incident.
#
# The file's absence is itself the alarm: CollectorHeartbeat stops arriving and
# the dead-man rule fires. Every other reading is best effort, so a table that
# is missing or failing costs its own lines and nothing else.

# COMMAND ----------

# DBTITLE 1,Imports and configuration
import json
import os
from dataclasses import asdict
from datetime import datetime, timedelta, timezone
from functools import cache

from openjii.centrum.constants import DEVICE_LAST_ACTIVITY_TABLE, INGEST_HEALTHCHECKS_TABLE
from openjii.heartbeat import (
    ACTIVE_CONTRIBUTORS_7D_METRIC,
    ACTIVE_DEVICES_7D_METRIC,
    ACTIVE_DEVICES_30D_METRIC,
    ACTIVE_EXPERIMENTS_7D_METRIC,
    BROKER_TO_API_LATENCY_METRIC,
    COLLECTOR_HEARTBEAT_METRIC,
    DATA_NAMESPACE,
    DATABRICKS_DAILY_COST_METRIC,
    DATABRICKS_DAILY_COST_PERCENT_OF_LIMIT_METRIC,
    DATABRICKS_MONTH_PROJECTED_COST_METRIC,
    DATABRICKS_MONTH_TO_DATE_COST_METRIC,
    DATABRICKS_PREVIOUS_MONTH_COST_METRIC,
    DATABRICKS_PREVIOUS_MONTH_TO_DATE_COST_METRIC,
    DATABRICKS_WEEKLY_COST_METRIC,
    DRIVER_OLD_GEN_METRIC,
    EXPERIMENT_LATENCY_METRIC,
    EXPERIMENT_ROWS_METRIC,
    FLOW_BATCH_P95_METRIC,
    FLOW_BATCHES_DETAIL,
    FLOW_BUSY_METRIC,
    FLOW_RESTARTS_METRIC,
    GOLD_AGE_METRIC,
    HEALTHCHECK_AGE_METRIC,
    HEALTHCHECK_LATENCY_METRIC,
    INGEST_BAD_PAYLOAD_RATE_METRIC,
    INGEST_IDLE_METRIC,
    INGEST_LATENCY_METRIC,
    INGEST_QUALITY_DETAIL,
    INGESTED_ROWS_METRIC,
    LOGGERS_STARTED_7D_METRIC,
    MACRO_BACKLOG_METRIC,
    MACRO_CAUSES,
    MACRO_FAILED_ROWS_METRIC,
    MACRO_IDLE_METRIC,
    MACRO_LATENCY_METRIC,
    MACRO_PROTOCOL_FAILURES_DETAIL,
    MACRO_PROTOCOL_FAILURES_METRIC,
    MACRO_RESULT_ROWS_METRIC,
    MAX_DETAIL_ROWS,
    MEASUREMENT_COPIES_METRIC,
    MEASUREMENTS_7D_METRIC,
    MEASUREMENTS_24H_METRIC,
    METRICS_AGE_METRIC,
    PATH_BUCKET_MINUTES,
    PIPELINE_CLUSTER_STARTS_METRIC,
    PROTOCOL_WINDOW_HOURS,
    RESEARCHERS_STARTED_7D_METRIC,
    SILENT_DEVICES_DETAIL,
    SILENT_DEVICES_METRIC,
    STALE_EXPERIMENTS_DETAIL,
    STALE_EXPERIMENTS_METRIC,
    USAGE_NAMESPACE,
    WATCHED_FLOWS,
    WEEKLY_MEASUREMENTS_METRIC,
    activity_sql,
    cluster_starts,
    cost_components,
    cost_windows,
    cost_windows_sql,
    daily_cost_sql,
    detail,
    failed_rows_by_cause_sql,
    heartbeat_key,
    hop,
    bronze_idle_sql,
    ingest_healthcheck_sql,
    ingest_quality_sql,
    latest_full_collection,
    latest_pipeline_hour,
    loggers_started_sql,
    minutes_since,
    observation,
    spend_limit_due,
    spend_limits,
    previous_bucket,
    protocol_failures_sql,
    researchers_started_sql,
    run_collectors,
    slow_figures_due,
    silent_roster_sql,
    to_ndjson,
    weekly_measurements_sql,
)
from openjii.metrics import ACTIVITY_WINDOW_DAYS, ACTIVITY_WINDOWS_TABLE
from pyspark.sql import SparkSession

spark = SparkSession.builder.getOrCreate()

# Registered before they are read so a hand run in the workspace shows them.
# An empty value fails loudly: a defaulted environment would label datapoints
# with the wrong one, which is worse than no datapoints.
WIDGETS = (
    "CATALOG_NAME",
    "CENTRAL_SCHEMA",
    "METRICS_SCHEMA",
    "ENVIRONMENT",
    "HEARTBEAT_LOCATION",
    "PIPELINE_LOGS_PATH",
    "COST_COMPONENTS",
    "WORKSPACE_ID",
)
for name in WIDGETS:
    dbutils.widgets.text(name, "")


def required_widget(name: str) -> str:
    value = dbutils.widgets.get(name).strip()
    if not value:
        raise ValueError(f"widget {name} is required and empty")
    return value


CATALOG_NAME = required_widget("CATALOG_NAME")
CENTRAL_SCHEMA = required_widget("CENTRAL_SCHEMA")
METRICS_SCHEMA = required_widget("METRICS_SCHEMA")
ENVIRONMENT = required_widget("ENVIRONMENT")
HEARTBEAT_LOCATION = required_widget("HEARTBEAT_LOCATION")
PIPELINE_LOGS_PATH = required_widget("PIPELINE_LOGS_PATH")
COST_COMPONENTS = json.loads(required_widget("COST_COMPONENTS"))
WORKSPACE_ID = required_widget("WORKSPACE_ID")

EXPERIMENT_STATUS = f"{CATALOG_NAME}.{CENTRAL_SCHEMA}.experiment_status"
ACTIVITY_WINDOWS = f"{CATALOG_NAME}.{METRICS_SCHEMA}.{ACTIVITY_WINDOWS_TABLE}"
DEVICE_LAST_ACTIVITY = f"{CATALOG_NAME}.{CENTRAL_SCHEMA}.{DEVICE_LAST_ACTIVITY_TABLE}"
RAW_DATA = f"{CATALOG_NAME}.{CENTRAL_SCHEMA}.raw_data"
INGEST_HEALTHCHECKS = f"{CATALOG_NAME}.{CENTRAL_SCHEMA}.{INGEST_HEALTHCHECKS_TABLE}"
CLEAN_DATA = f"{CATALOG_NAME}.{CENTRAL_SCHEMA}.clean_data"
EXPERIMENT_RAW_DATA = f"{CATALOG_NAME}.{CENTRAL_SCHEMA}.experiment_raw_data"
EXPERIMENT_MACRO_DATA = f"{CATALOG_NAME}.{CENTRAL_SCHEMA}.experiment_macro_data"

# A bucket starts at most an hour back. The pipelines commit every few seconds,
# so this reaches about ninety minutes in prod, and commit_versions raises
# rather than undercount when it falls short.
HISTORY_DEPTH = 1000

# A row processed this recently is in flight to its macros, not waiting.
MACRO_IN_FLIGHT_MINUTES = 15

# A driver with no full collection this recent is under no memory pressure, or has stopped.
# CloudWatch also refuses datapoints older than two weeks, which a stopped pipeline's log would be.
DRIVER_GC_MAX_AGE = timedelta(hours=1)

# A driver's hour reaches the volume about an hour after it closes, so the latest is two to three hours
# old when read. One older than this belongs to a pipeline that has stopped, and so does a driver that
# has written nothing for as long.
FLOW_HOUR_MAX_AGE = timedelta(hours=4)


# Databricks captures driver stdout; the logging module is often swallowed in jobs
def log(msg: str, level: str = "INFO"):
    print(f"[{level}] {msg}", flush=True)


def data_point(metric: str, value: float, now: datetime, unit: str = "Count") -> dict:
    return observation(metric, value, DATA_NAMESPACE, now, ENVIRONMENT, unit)


def usage_point(metric: str, value: float, now: datetime) -> dict:
    return observation(metric, value, USAGE_NAMESPACE, now, ENVIRONMENT, "Count")


# COMMAND ----------


# DBTITLE 1,Collectors
def collect_experiment_status(now: datetime) -> list[dict]:
    """Gold materialization age and the stale-experiment roster.

    experiment_status is a view over gold, so its newest latest_processed_timestamp
    is when gold last received a row.

    experiment_status marks every experiment that ever finished as stale, so
    the count and roster are limited to experiments that received data inside
    the activity window: those are the ones that stopped, not the ones that
    ended. Newest to go quiet first, since that is the one someone can act on.
    """
    in_window = f"latest_processed_timestamp >= current_timestamp() - INTERVAL {ACTIVITY_WINDOW_DAYS} DAYS"

    totals = spark.sql(f"""
        SELECT
            COUNT(*) AS experiments,
            COUNT_IF(status = 'stale' AND {in_window}) AS stale,
            MAX(latest_processed_timestamp) AS last_materialized
        FROM {EXPERIMENT_STATUS}
    """).first()

    if totals is None or totals["experiments"] == 0:
        log("experiment_status is empty; emitting no freshness metrics", "WARN")
        return []

    records = []

    age = minutes_since(totals["last_materialized"], now)
    if age is not None:
        records.append(data_point(GOLD_AGE_METRIC, age, now, "None"))

    records.append(data_point(STALE_EXPERIMENTS_METRIC, totals["stale"], now))

    roster = spark.sql(f"""
        SELECT experiment_id, latest_processed_timestamp
        FROM {EXPERIMENT_STATUS}
        WHERE status = 'stale' AND {in_window}
        ORDER BY latest_processed_timestamp DESC
        LIMIT {MAX_DETAIL_ROWS}
    """).collect()
    records.append(detail(STALE_EXPERIMENTS_DETAIL, [row.asDict() for row in roster], total=totals["stale"]))

    return records


def collect_metrics_age(now: datetime) -> list[dict]:
    """How old the metrics pipeline's tables are.

    activity_windows is rewritten on every metrics refresh, so its computed_at
    is when that pipeline's numbers were last true.
    """
    row = spark.table(ACTIVITY_WINDOWS).first()
    if row is None:
        log("activity_windows is empty; emitting no metrics age", "WARN")
        return []

    age = minutes_since(row["computed_at"], now)
    return [] if age is None else [data_point(METRICS_AGE_METRIC, age, now, "None")]


def collect_activity(now: datetime) -> list[dict]:
    """The usage gauges: measurements and who made them over a day, a week and a month."""
    row = spark.sql(activity_sql(CLEAN_DATA)).first()

    return [
        usage_point(MEASUREMENTS_24H_METRIC, row["measurements_24h"], now),
        usage_point(ACTIVE_DEVICES_30D_METRIC, row["devices_30d"], now),
        usage_point(MEASUREMENTS_7D_METRIC, row["measurements_7d"], now),
        usage_point(ACTIVE_DEVICES_7D_METRIC, row["devices_7d"], now),
        usage_point(ACTIVE_EXPERIMENTS_7D_METRIC, row["experiments_7d"], now),
        usage_point(ACTIVE_CONTRIBUTORS_7D_METRIC, row["contributors_7d"], now),
    ]


def collect_first_measurements(now: datetime) -> list[dict]:
    """Researchers and loggers whose first measurement fell in the last seven days."""
    researchers = spark.sql(researchers_started_sql(CLEAN_DATA)).first()
    loggers = spark.sql(loggers_started_sql(CLEAN_DATA)).first()
    return [
        usage_point(RESEARCHERS_STARTED_7D_METRIC, researchers["started"], now),
        usage_point(LOGGERS_STARTED_7D_METRIC, loggers["started"], now),
    ]


def collect_device_silence(now: datetime) -> list[dict]:
    """Silent-device count plus the roster, longest quiet first."""
    # A fleet-wide outage makes every device silent, so only the roster's rows reach the driver,
    # each with the count the same statement took.
    rows = spark.sql(silent_roster_sql(CLEAN_DATA, DEVICE_LAST_ACTIVITY, MAX_DETAIL_ROWS)).collect()
    total = rows[0]["silent_devices"] if rows else 0

    roster = [
        {column: value for column, value in row.asDict().items() if column != "silent_devices"}
        for row in rows
    ]

    return [
        data_point(SILENT_DEVICES_METRIC, total, now),
        detail(SILENT_DEVICES_DETAIL, roster, total=total),
    ]


def collect_ingest_quality(now: datetime) -> list[dict]:
    """Bad-payload share of the last day's ingest, as a percentage, and the count behind each reason."""
    row = spark.sql(ingest_quality_sql(RAW_DATA, CLEAN_DATA)).first()

    return [
        data_point(INGEST_BAD_PAYLOAD_RATE_METRIC, round(row["bad_rate"] * 100, 2), now, "Percent"),
        detail(INGEST_QUALITY_DETAIL, [row.asDict()]),
    ]


def sql_time(value: datetime) -> str:
    return f"timestamp'{value.astimezone(timezone.utc):%Y-%m-%d %H:%M:%S}+00:00'"


# Several collectors read the same table's half hour.
@cache
def commit_versions(table: str, start: datetime, end: datetime) -> tuple[int, int] | None:
    """The streaming commits in [start, end) as a version range, or None when
    there were none. table_changes() refuses a time window with no commits, so
    the window is turned into versions first."""
    in_window = (
        f"operation = 'STREAMING UPDATE' AND timestamp >= {sql_time(start)} AND timestamp < {sql_time(end)}"
    )
    row = spark.sql(f"""
        SELECT min(version) FILTER (WHERE {in_window}) AS lo,
               max(version) FILTER (WHERE {in_window}) AS hi,
               count(*) = {HISTORY_DEPTH} AND min(timestamp) > {sql_time(start)} AS falls_short
        FROM (DESCRIBE HISTORY {table} LIMIT {HISTORY_DEPTH})
    """).first()
    if row["falls_short"]:
        raise RuntimeError(f"the last {HISTORY_DEPTH} commits of {table} do not reach back to {start}")
    if row["lo"] is None:
        return None
    return row["lo"], row["hi"]


def idle_minutes(table: str) -> float | None:
    """Minutes since the stage last committed rows, measured at query time: the
    pipelines commit every few seconds, so against the run's start this would
    read negative. A streaming table only commits when rows arrive, so this
    reads as a stall only beside data still arriving."""
    row = spark.sql(f"""
        SELECT round((unix_millis(current_timestamp()) - unix_millis(max(timestamp))) / 60000, 1) AS idle
        FROM (DESCRIBE HISTORY {table} LIMIT {HISTORY_DEPTH})
        WHERE operation = 'STREAMING UPDATE'
    """).first()
    return row["idle"]


# The data path runs as one collector per stage, so a stage that fails costs
# its own series and the others still report.
def collect_ingest(now: datetime) -> list[dict]:
    """Rows into bronze in the last closed half hour, and p95 from each row's
    Kinesis arrival to its ingestion."""
    start, end = previous_bucket(now, PATH_BUCKET_MINUTES)

    bronze = spark.sql(f"""
        SELECT count(*) AS rows,
               percentile(unix_millis(ingestion_timestamp) - unix_millis(kinesis_arrival_time), 0.95) / 1000 AS p95
        FROM {RAW_DATA}
        WHERE ingest_date BETWEEN date'{start:%Y-%m-%d}' AND date'{end:%Y-%m-%d}'
          AND ingestion_timestamp >= {sql_time(start)} AND ingestion_timestamp < {sql_time(end)}
    """).first()

    return hop(
        INGESTED_ROWS_METRIC,
        INGEST_LATENCY_METRIC,
        bronze["rows"],
        bronze["p95"],
        start,
        DATA_NAMESPACE,
        ENVIRONMENT,
    )


def collect_ingest_healthcheck(now: datetime) -> list[dict]:
    """The whole ingest path as one probe: minutes since the newest health check message reached
    Kinesis, and p95 from a message's sending to bronze's write over the last hour. A table with no
    message, or not created yet, emits neither, which reads as No data and trips the age's dead-man."""
    if not spark.catalog.tableExists(INGEST_HEALTHCHECKS):
        log("ingest_healthchecks does not exist yet; emitting no health check signal", "WARN")
        return []

    row = spark.sql(ingest_healthcheck_sql(INGEST_HEALTHCHECKS)).first()

    records = []
    if row["age_minutes"] is not None:
        records.append(data_point(HEALTHCHECK_AGE_METRIC, row["age_minutes"], now, "None"))
    if row["p95_seconds"] is not None:
        records.append(data_point(HEALTHCHECK_LATENCY_METRIC, round(row["p95_seconds"], 1), now, "Seconds"))

    return records


def collect_experiment_rows(now: datetime) -> list[dict]:
    """Rows committed to the experiment table in the last closed half hour, and
    p95 from each batch's processing to its commit."""
    start, end = previous_bucket(now, PATH_BUCKET_MINUTES)

    versions = commit_versions(EXPERIMENT_RAW_DATA, start, end)
    if versions is None:
        return hop(
            EXPERIMENT_ROWS_METRIC, EXPERIMENT_LATENCY_METRIC, 0, None, start, DATA_NAMESPACE, ENVIRONMENT
        )

    gold = spark.sql(f"""
        SELECT count(*) AS rows,
               percentile(unix_millis(_commit_timestamp) - unix_millis(processed_timestamp), 0.95) / 1000 AS p95
        FROM table_changes('{EXPERIMENT_RAW_DATA}', {versions[0]}, {versions[1]})
        WHERE _change_type = 'insert'
    """).first()

    return hop(
        EXPERIMENT_ROWS_METRIC,
        EXPERIMENT_LATENCY_METRIC,
        gold["rows"],
        gold["p95"],
        start,
        DATA_NAMESPACE,
        ENVIRONMENT,
    )


def collect_measurement_copies(now: datetime) -> list[dict]:
    """Rows committed to the experiment table in the last closed half hour that repeat a capture:
    every row of an experiment, id, timestamp and device after its first. Such a copy is a phone
    re-publishing a record, or a device sending a capture again.

    Row tracking keeps the version that wrote each row, through compaction too, so two copies one
    batch wrote are told apart and a copy counts in the half hour that committed it."""
    start, end = previous_bucket(now, PATH_BUCKET_MINUTES)

    versions = commit_versions(EXPERIMENT_RAW_DATA, start, end)
    if versions is None:
        return [data_point(MEASUREMENT_COPIES_METRIC, 0, start)]
    lo, hi = versions

    row = spark.sql(f"""
        WITH arrived AS (
          SELECT DISTINCT experiment_id, id, timestamp, device_id
          FROM table_changes('{EXPERIMENT_RAW_DATA}', {lo}, {hi})
          WHERE _change_type = 'insert'
        ),
        captures AS (
          SELECT count_if(held._metadata.row_commit_version BETWEEN {lo} AND {hi}) AS in_bucket,
                 min(held._metadata.row_commit_version) AS first_version
          FROM {EXPERIMENT_RAW_DATA} AS held
          JOIN arrived
            ON held.experiment_id = arrived.experiment_id AND held.id = arrived.id
           AND held.timestamp = arrived.timestamp AND held.device_id <=> arrived.device_id
          GROUP BY held.experiment_id, held.id, held.timestamp, held.device_id
        )
        SELECT coalesce(sum(in_bucket - CASE WHEN first_version >= {lo} THEN 1 ELSE 0 END), 0) AS copies
        FROM captures
    """).first()

    return [data_point(MEASUREMENT_COPIES_METRIC, row["copies"], start)]


def collect_broker_to_api(now: datetime) -> list[dict]:
    """The whole trip in one number: p95 from the IoT broker receiving a message
    to its row committing in the experiment table the API reads, for rows
    committed in the last closed half hour."""
    start, end = previous_bucket(now, PATH_BUCKET_MINUTES)

    versions = commit_versions(EXPERIMENT_RAW_DATA, start, end)
    if versions is None:
        return []

    trip = spark.sql(f"""
        SELECT percentile(unix_millis(_commit_timestamp) - unix_millis(arrival_timestamp), 0.95) / 1000 AS p95
        FROM table_changes('{EXPERIMENT_RAW_DATA}', {versions[0]}, {versions[1]})
        WHERE _change_type = 'insert' AND arrival_timestamp IS NOT NULL
    """).first()
    if trip["p95"] is None:
        return []

    return [
        observation(
            BROKER_TO_API_LATENCY_METRIC, round(trip["p95"], 1), DATA_NAMESPACE, start, ENVIRONMENT, "Seconds"
        )
    ]


def collect_macro_results(now: datetime) -> list[dict]:
    """Macro results committed in the last closed half hour, and p95 from each
    source row's commit to its result's.

    After an outage a result's source row can be any age, so the source commits
    are found by row tracking's commit version rather than a fixed lookback. Row
    ids can repeat across the table's history, so a result is matched to its
    source by id and processing time together.
    """
    start, end = previous_bucket(now, PATH_BUCKET_MINUTES)

    versions = commit_versions(EXPERIMENT_MACRO_DATA, start, end)
    if versions is None:
        return hop(
            MACRO_RESULT_ROWS_METRIC, MACRO_LATENCY_METRIC, 0, None, start, DATA_NAMESPACE, ENVIRONMENT
        )

    results = f"""
        SELECT raw_id, processed_timestamp, _commit_timestamp AS at
        FROM table_changes('{EXPERIMENT_MACRO_DATA}', {versions[0]}, {versions[1]})
        WHERE _change_type = 'insert'
    """
    sources = spark.sql(f"""
        WITH macro AS ({results})
        SELECT count(*) AS rows,
               min(gold._metadata.row_commit_version) AS lo,
               max(gold._metadata.row_commit_version) AS hi
        FROM macro LEFT JOIN {EXPERIMENT_RAW_DATA} gold
          ON gold.id = macro.raw_id AND gold.processed_timestamp = macro.processed_timestamp
    """).first()

    p95 = None
    if sources["lo"] is not None:
        p95 = spark.sql(f"""
            WITH macro AS ({results}),
            gold AS (
                SELECT id, processed_timestamp, _commit_timestamp AS at
                FROM table_changes('{EXPERIMENT_RAW_DATA}', {sources["lo"]}, {sources["hi"]})
                WHERE _change_type = 'insert'
            )
            SELECT percentile(unix_millis(macro.at) - unix_millis(gold.at), 0.95) / 1000 AS p95
            FROM macro JOIN gold ON gold.id = macro.raw_id AND gold.processed_timestamp = macro.processed_timestamp
        """).first()["p95"]

    return hop(
        MACRO_RESULT_ROWS_METRIC,
        MACRO_LATENCY_METRIC,
        sources["rows"],
        p95,
        start,
        DATA_NAMESPACE,
        ENVIRONMENT,
    )


def collect_macro_backlog(now: datetime) -> list[dict]:
    """Rows that need macros and have waited past the in-flight window without
    any result, however long ago they arrived. A failed macro still writes a
    result row, so this is zero in steady state."""
    backlog = spark.sql(f"""
        SELECT count(*) AS rows
        FROM {EXPERIMENT_RAW_DATA} r
        WHERE r.processed_timestamp < current_timestamp() - INTERVAL {MACRO_IN_FLIGHT_MINUTES} MINUTES
          AND size(r.macros) > 0
          AND NOT coalesce(r.skip_macro_processing, false)
          AND NOT EXISTS (SELECT 1 FROM {EXPERIMENT_MACRO_DATA} m WHERE m.raw_id = r.id)
    """).first()

    return [data_point(MACRO_BACKLOG_METRIC, backlog["rows"], now)]


def collect_macro_failures(now: datetime) -> list[dict]:
    """Macro results committed in the last closed half hour that carry an error, per cause,
    zero for a cause with none so its series never goes quiet."""
    start, end = previous_bucket(now, PATH_BUCKET_MINUTES)

    failed = {}
    versions = commit_versions(EXPERIMENT_MACRO_DATA, start, end)
    if versions is not None:
        results = f"""
            SELECT macro_error
            FROM table_changes('{EXPERIMENT_MACRO_DATA}', {versions[0]}, {versions[1]})
            WHERE _change_type = 'insert'
        """
        failed = {row["cause"]: row["rows"] for row in spark.sql(failed_rows_by_cause_sql(results)).collect()}

    return [
        observation(
            MACRO_FAILED_ROWS_METRIC,
            failed.get(cause, 0),
            DATA_NAMESPACE,
            start,
            ENVIRONMENT,
            "Count",
            {"Cause": cause},
        )
        for cause in MACRO_CAUSES
    ]


def collect_macro_protocol_failures(now: datetime) -> list[dict]:
    """Macros failing on one protocol while working on another over the last day, with the
    roster of each pair."""
    since = sql_time(now - timedelta(hours=PROTOCOL_WINDOW_HOURS))
    pairs = [
        row.asDict()
        for row in spark.sql(
            protocol_failures_sql(EXPERIMENT_MACRO_DATA, EXPERIMENT_RAW_DATA, since)
        ).collect()
    ]

    return [
        data_point(MACRO_PROTOCOL_FAILURES_METRIC, len(pairs), now),
        detail(MACRO_PROTOCOL_FAILURES_DETAIL, pairs),
    ]


def collect_path_idle(now: datetime) -> list[dict]:
    """Minutes since bronze last wrote rows and the macro results last committed."""
    bronze = spark.sql(bronze_idle_sql(RAW_DATA)).first()
    records = [data_point(INGEST_IDLE_METRIC, bronze["idle"], now, "None")]

    macro_idle = idle_minutes(EXPERIMENT_MACRO_DATA)
    if macro_idle is not None:
        records.append(data_point(MACRO_IDLE_METRIC, macro_idle, now, "None"))

    return records


def collect_driver_heap(now: datetime) -> list[dict]:
    """How full each classic pipeline's driver left its old generation at its
    latest full collection, stamped when that collection ran."""
    records = []
    for pipeline in sorted(os.listdir(PIPELINE_LOGS_PATH)):
        collection = latest_full_collection(os.path.join(PIPELINE_LOGS_PATH, pipeline))
        if collection is None or now - collection.at > DRIVER_GC_MAX_AGE:
            continue
        records.append(
            observation(
                DRIVER_OLD_GEN_METRIC,
                collection.old_gen_percent,
                DATA_NAMESPACE,
                collection.at,
                ENVIRONMENT,
                "Percent",
                {"Pipeline": pipeline},
            )
        )

    return records


def collect_flow_batches(now: datetime) -> list[dict]:
    """How much of its latest logged hour each watched flow spent in batches, their p95 and how many of its
    runs started, stamped at the hour's start, with each flow's batch count in the roster. A flow that ran
    no batch has no p95, so it publishes none."""
    since = (now - FLOW_HOUR_MAX_AGE).timestamp()
    records = []
    roster = []
    for pipeline in sorted(os.listdir(PIPELINE_LOGS_PATH)):
        flows = WATCHED_FLOWS.get(pipeline)
        if flows is None:
            continue
        logged = latest_pipeline_hour(os.path.join(PIPELINE_LOGS_PATH, pipeline), flows, since)
        if logged is None or now - logged.hour > FLOW_HOUR_MAX_AGE:
            continue

        for flow in logged.flows:
            dimensions = {"Pipeline": pipeline, "Flow": flow.flow}
            records.append(
                observation(
                    FLOW_BUSY_METRIC,
                    flow.busy_percent,
                    DATA_NAMESPACE,
                    logged.hour,
                    ENVIRONMENT,
                    "Percent",
                    dimensions,
                )
            )
            records.append(
                observation(
                    FLOW_RESTARTS_METRIC,
                    flow.restarts,
                    DATA_NAMESPACE,
                    logged.hour,
                    ENVIRONMENT,
                    "Count",
                    dimensions,
                )
            )
            if flow.p95_seconds is not None:
                records.append(
                    observation(
                        FLOW_BATCH_P95_METRIC,
                        flow.p95_seconds,
                        DATA_NAMESPACE,
                        logged.hour,
                        ENVIRONMENT,
                        "Seconds",
                        dimensions,
                    )
                )
            roster.append({"pipeline": pipeline, "hour": logged.hour.isoformat(), **asdict(flow)})

    records.append(detail(FLOW_BATCHES_DETAIL, roster))
    return records


def collect_cluster_starts(now: datetime) -> list[dict]:
    """Clusters each pipeline created in the last closed hour, stamped at its start. Read from the
    cluster ids, so a pipeline that keeps replacing its cluster shows within the half hour."""
    hour = (now - timedelta(hours=1)).replace(minute=0, second=0, microsecond=0)
    return [
        observation(
            PIPELINE_CLUSTER_STARTS_METRIC,
            cluster_starts(os.path.join(PIPELINE_LOGS_PATH, pipeline), hour),
            DATA_NAMESPACE,
            hour,
            ENVIRONMENT,
            "Count",
            {"Pipeline": pipeline},
        )
        for pipeline in sorted(os.listdir(PIPELINE_LOGS_PATH))
    ]


def collect_databricks_cost(now: datetime) -> list[dict]:
    """Databricks spend at list price per component for yesterday and the latest complete
    week, and in total for the month, each stamped when its window closed. A component that
    spent nothing reads zero, so its series never goes quiet."""
    windows = cost_windows(now)
    spend = {
        row["component"]: row
        for row in spark.sql(cost_windows_sql(COST_COMPONENTS, WORKSPACE_ID, windows)).collect()
    }
    components = cost_components(COST_COMPONENTS)

    def usd(component: str, window: str) -> float:
        return float(spend[component][window]) if component in spend else 0.0

    def total(window: str) -> float:
        return round(sum(usd(component, window) for component in components), 2)

    def cost_point(metric: str, value: float, at: datetime, component: str | None = None) -> dict:
        dimensions = None if component is None else {"Component": component}
        return observation(metric, value, USAGE_NAMESPACE, at, ENVIRONMENT, "None", dimensions)

    month_to_date = total("month_to_date_usd")

    return [
        *[
            cost_point(DATABRICKS_DAILY_COST_METRIC, usd(c, "day_usd"), windows.day_closed_at, c)
            for c in components
        ],
        *[
            cost_point(DATABRICKS_WEEKLY_COST_METRIC, usd(c, "week_usd"), windows.week_closed_at, c)
            for c in components
        ],
        cost_point(DATABRICKS_MONTH_TO_DATE_COST_METRIC, month_to_date, windows.day_closed_at),
        cost_point(
            DATABRICKS_PREVIOUS_MONTH_TO_DATE_COST_METRIC,
            total("previous_month_to_date_usd"),
            windows.day_closed_at,
        ),
        cost_point(DATABRICKS_PREVIOUS_MONTH_COST_METRIC, total("previous_month_usd"), windows.day_closed_at),
        cost_point(
            DATABRICKS_MONTH_PROJECTED_COST_METRIC,
            round(windows.projected(month_to_date), 2),
            windows.day_closed_at,
        ),
    ]


def collect_databricks_spend_limit(now: datetime) -> list[dict]:
    """Yesterday's spend per component as a share of its limit, stamped when the day closed, once
    the billing tables have most of it. Until then the spend rule keeps reading the day before."""
    if not spend_limit_due(now):
        return []

    windows = cost_windows(now)
    spend = {
        (row["component"], row["usage_date"]): float(row["usd"])
        for row in spark.sql(daily_cost_sql(COST_COMPONENTS, WORKSPACE_ID, windows)).collect()
    }

    return [
        observation(
            DATABRICKS_DAILY_COST_PERCENT_OF_LIMIT_METRIC,
            percent,
            USAGE_NAMESPACE,
            windows.day_closed_at,
            ENVIRONMENT,
            "None",
            {"Component": component},
        )
        for component, percent in spend_limits(spend, cost_components(COST_COMPONENTS), windows).items()
    ]


def collect_weekly_measurements(now: datetime) -> list[dict]:
    """Measurements taken in the latest complete week, stamped when it closed, for its cost per
    measurement. Republished all week, since offline phones upload days late."""
    windows = cost_windows(now)
    row = spark.sql(weekly_measurements_sql(CLEAN_DATA, windows)).first()

    return [usage_point(WEEKLY_MEASUREMENTS_METRIC, row["measurements"], windows.week_closed_at)]


# COMMAND ----------

# DBTITLE 1,Write the heartbeat file
now = datetime.now(timezone.utc)

# Emitted first and unconditionally: this datapoint is the liveness proof whose
# absence the dead-man rule alarms on, so it must survive an empty lakehouse.
records = [data_point(COLLECTOR_HEARTBEAT_METRIC, 1, now)]

collectors = [
    ("experiment_status", collect_experiment_status),
    ("metrics_age", collect_metrics_age),
    ("device_silence", collect_device_silence),
    ("ingest_quality", collect_ingest_quality),
    ("ingest", collect_ingest),
    ("ingest_healthcheck", collect_ingest_healthcheck),
    ("experiment_rows", collect_experiment_rows),
    ("measurement_copies", collect_measurement_copies),
    ("broker_to_api", collect_broker_to_api),
    ("macro_results", collect_macro_results),
    ("macro_backlog", collect_macro_backlog),
    ("macro_failures", collect_macro_failures),
    ("macro_protocol_failures", collect_macro_protocol_failures),
    ("path_idle", collect_path_idle),
    ("driver_heap", collect_driver_heap),
    ("flow_batches", collect_flow_batches),
    ("cluster_starts", collect_cluster_starts),
]
if slow_figures_due(now):
    collectors += [
        ("activity", collect_activity),
        ("first_measurements", collect_first_measurements),
        ("databricks_cost", collect_databricks_cost),
        ("databricks_spend_limit", collect_databricks_spend_limit),
        ("weekly_measurements", collect_weekly_measurements),
    ]
records.extend(run_collectors(collectors, now, ENVIRONMENT, log))

target = f"{HEARTBEAT_LOCATION.rstrip('/')}/{heartbeat_key(now)}"
dbutils.fs.put(target, to_ndjson(records), overwrite=True)

log(f"wrote {len(records)} records to {target}")
dbutils.notebook.exit(json.dumps({"status": "ok", "records": len(records), "path": target}))
