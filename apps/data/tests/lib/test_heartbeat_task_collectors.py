"""Collectors of the heartbeat task, run against local Spark with the table reads they make."""

from __future__ import annotations

import ast
import gzip
import os
import re
from collections.abc import Callable, Iterator
from dataclasses import asdict
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, cast

import pytest
from openjii.heartbeat import (
    ACTIVE_CONTRIBUTORS_7D_METRIC,
    ACTIVE_DEVICES_7D_METRIC,
    ACTIVE_DEVICES_30D_METRIC,
    ACTIVE_EXPERIMENTS_7D_METRIC,
    DATA_NAMESPACE,
    FLOW_BATCH_P95_METRIC,
    FLOW_BATCHES_DETAIL,
    FLOW_BUSY_METRIC,
    FLOW_RESTARTS_METRIC,
    HEALTHCHECK_AGE_METRIC,
    HEALTHCHECK_LATENCY_METRIC,
    INGEST_BAD_PAYLOAD_RATE_METRIC,
    INGEST_IDLE_METRIC,
    INGEST_QUALITY_DETAIL,
    MACRO_IDLE_METRIC,
    MAX_DETAIL_ROWS,
    MEASUREMENTS_7D_METRIC,
    MEASUREMENTS_24H_METRIC,
    SILENT_DEVICES_DETAIL,
    SILENT_DEVICES_METRIC,
    USAGE_NAMESPACE,
    WATCHED_FLOWS,
    activity_sql,
    bronze_idle_sql,
    detail,
    ingest_healthcheck_sql,
    ingest_quality_sql,
    latest_pipeline_hour,
    observation,
    silent_roster_sql,
)
from pyspark.sql import DataFrame, SparkSession

pytestmark = pytest.mark.spark

_TASK_PATH = Path(__file__).parents[2] / "src/tasks/metrics_heartbeat_task.py"
_NAMES = {
    "HISTORY_DEPTH",
    "log",
    "data_point",
    "usage_point",
    "collect_activity",
    "collect_device_silence",
    "collect_ingest_quality",
    "idle_minutes",
    "collect_ingest_healthcheck",
    "collect_path_idle",
    "FLOW_HOUR_MAX_AGE",
    "collect_flow_batches",
}
_NOW = datetime(2026, 11, 3, 12, 0, tzinfo=timezone.utc)

_HEALTHCHECK_SCHEMA = "sent_at TIMESTAMP, kinesis_arrival_time TIMESTAMP, ingestion_timestamp TIMESTAMP"


def _defined_name(node: ast.stmt) -> str | None:
    if isinstance(node, ast.FunctionDef):
        return node.name
    if isinstance(node, ast.Assign) and isinstance(node.targets[0], ast.Name):
        return node.targets[0].id
    return None


class _Lakehouse:
    """The session, with DESCRIBE HISTORY (a Delta command) answered from a `history` view."""

    def __init__(self, session: SparkSession) -> None:
        self.catalog = session.catalog
        self._session = session

    def sql(self, query: str) -> DataFrame:
        return self._session.sql(re.sub(r"\(DESCRIBE HISTORY \S+ LIMIT \d+\)", "history", query))


def _task(session: SparkSession) -> dict[str, Any]:
    module = ast.parse(_TASK_PATH.read_text())
    body = [node for node in module.body if _defined_name(node) in _NAMES]
    namespace: dict[str, Any] = {
        "spark": _Lakehouse(session),
        "ENVIRONMENT": "dev",
        "INGEST_HEALTHCHECKS": "ingest_healthchecks",
        "RAW_DATA": "raw_data",
        "CLEAN_DATA": "clean_data",
        "DEVICE_LAST_ACTIVITY": "device_last_activity",
        "EXPERIMENT_MACRO_DATA": "experiment_macro_data",
        "USAGE_NAMESPACE": USAGE_NAMESPACE,
        "MEASUREMENTS_24H_METRIC": MEASUREMENTS_24H_METRIC,
        "MEASUREMENTS_7D_METRIC": MEASUREMENTS_7D_METRIC,
        "ACTIVE_DEVICES_7D_METRIC": ACTIVE_DEVICES_7D_METRIC,
        "ACTIVE_DEVICES_30D_METRIC": ACTIVE_DEVICES_30D_METRIC,
        "ACTIVE_EXPERIMENTS_7D_METRIC": ACTIVE_EXPERIMENTS_7D_METRIC,
        "ACTIVE_CONTRIBUTORS_7D_METRIC": ACTIVE_CONTRIBUTORS_7D_METRIC,
        "SILENT_DEVICES_METRIC": SILENT_DEVICES_METRIC,
        "SILENT_DEVICES_DETAIL": SILENT_DEVICES_DETAIL,
        "INGEST_BAD_PAYLOAD_RATE_METRIC": INGEST_BAD_PAYLOAD_RATE_METRIC,
        "INGEST_QUALITY_DETAIL": INGEST_QUALITY_DETAIL,
        "activity_sql": activity_sql,
        "silent_roster_sql": silent_roster_sql,
        "ingest_quality_sql": ingest_quality_sql,
        "INGEST_IDLE_METRIC": INGEST_IDLE_METRIC,
        "MACRO_IDLE_METRIC": MACRO_IDLE_METRIC,
        "bronze_idle_sql": bronze_idle_sql,
        "DATA_NAMESPACE": DATA_NAMESPACE,
        "HEALTHCHECK_AGE_METRIC": HEALTHCHECK_AGE_METRIC,
        "HEALTHCHECK_LATENCY_METRIC": HEALTHCHECK_LATENCY_METRIC,
        "ingest_healthcheck_sql": ingest_healthcheck_sql,
        "observation": observation,
        "os": os,
        "asdict": asdict,
        "timedelta": timedelta,
        "PIPELINE_LOGS_PATH": "",
        "WATCHED_FLOWS": WATCHED_FLOWS,
        "latest_pipeline_hour": latest_pipeline_hour,
        "FLOW_BUSY_METRIC": FLOW_BUSY_METRIC,
        "FLOW_RESTARTS_METRIC": FLOW_RESTARTS_METRIC,
        "FLOW_BATCH_P95_METRIC": FLOW_BATCH_P95_METRIC,
        "FLOW_BATCHES_DETAIL": FLOW_BATCHES_DETAIL,
        "detail": detail,
        "MAX_DETAIL_ROWS": MAX_DETAIL_ROWS,
    }
    exec(compile(ast.Module(body=body, type_ignores=[]), _TASK_PATH, "exec"), namespace)
    return namespace


@pytest.fixture(autouse=True)
def drop_views(spark: SparkSession) -> Iterator[None]:
    yield

    spark.catalog.dropTempView("history")
    spark.catalog.dropTempView("ingest_healthchecks")
    spark.catalog.dropTempView("raw_data")
    spark.catalog.dropTempView("clean_data")
    spark.catalog.dropTempView("device_last_activity")


def _history(spark: SparkSession, *commits: tuple[int, str, dict[str, str]]) -> None:
    rows = [(version, operation, metrics, ago) for version, (ago, operation, metrics) in enumerate(commits)]
    spark.createDataFrame(
        rows, "version BIGINT, operation STRING, operationMetrics MAP<STRING, STRING>, ago INT"
    ).selectExpr(
        "version",
        "current_timestamp() - make_interval(0, 0, 0, 0, 0, ago, 0) AS timestamp",
        "operation",
        "operationMetrics",
    ).createOrReplaceTempView("history")


def _idle(spark: SparkSession) -> float | None:
    return cast(Callable[[str], float | None], _task(spark)["idle_minutes"])("table")


def _commits_with_an_empty_batch_last(spark: SparkSession) -> None:
    _history(
        spark,
        (3, "STREAMING UPDATE", {"numOutputRows": "0"}),
        (40, "STREAMING UPDATE", {"numOutputRows": "120"}),
        (60, "STREAMING UPDATE", {"numOutputRows": "7"}),
        (1, "OPTIMIZE", {"numOutputRows": "999"}),
    )


def test_idle_counts_every_streaming_commit_by_default(spark: SparkSession) -> None:
    _commits_with_an_empty_batch_last(spark)

    assert _idle(spark) == pytest.approx(3, abs=0.2)


def test_bronze_idle_reads_its_newest_row_so_empty_commits_cannot_hide_a_stall(spark: SparkSession) -> None:
    _commits_with_an_empty_batch_last(spark)
    spark.sql(
        "SELECT current_timestamp() - INTERVAL 25 MINUTES AS ingestion_timestamp, "
        "to_date(current_timestamp() - INTERVAL 25 MINUTES) AS ingest_date"
    ).createOrReplaceTempView("raw_data")

    records = cast(Callable[[datetime], list[dict]], _task(spark)["collect_path_idle"])(_NOW)

    idle = {record["metric"]: record["value"] for record in records}
    assert idle[INGEST_IDLE_METRIC] == pytest.approx(25, abs=0.2)
    assert idle[MACRO_IDLE_METRIC] == pytest.approx(3, abs=0.2)


def _collect(spark: SparkSession) -> list[dict]:
    return cast(Callable[[datetime], list[dict]], _task(spark)["collect_ingest_healthcheck"])(_NOW)


def test_a_health_check_table_that_does_not_exist_yet_emits_nothing(spark: SparkSession) -> None:
    assert _collect(spark) == []


def test_an_empty_health_check_table_emits_nothing(spark: SparkSession) -> None:
    spark.createDataFrame([], _HEALTHCHECK_SCHEMA).createOrReplaceTempView("ingest_healthchecks")

    assert _collect(spark) == []


def test_a_health_check_table_with_a_message_emits_its_age_and_latency(spark: SparkSession) -> None:
    spark.sql(
        "SELECT current_timestamp() - INTERVAL 5 MINUTES AS sent_at, "
        "current_timestamp() - INTERVAL 5 MINUTES AS kinesis_arrival_time, "
        "current_timestamp() - INTERVAL 5 MINUTES + INTERVAL 3 SECONDS AS ingestion_timestamp"
    ).createOrReplaceTempView("ingest_healthchecks")

    records = _collect(spark)

    assert {record["metric"] for record in records} == {HEALTHCHECK_AGE_METRIC, HEALTHCHECK_LATENCY_METRIC}


def _silver(spark: SparkSession, *rows: tuple[str, str | None, int]) -> None:
    """Silver rows of one experiment and device: a client, its person, and minutes since it arrived."""
    spark.createDataFrame(rows, "client_id STRING, user_id STRING, minutes_ago INT").selectExpr(
        "'exp-1' AS experiment_id",
        "'sensor-1' AS device_id",
        "client_id",
        "user_id",
        "CAST(current_timestamp() - make_interval(0, 0, 0, 0, 0, minutes_ago) AS TIMESTAMP) AS timestamp",
        "CAST(current_timestamp() - make_interval(0, 0, 0, 0, 0, minutes_ago) AS TIMESTAMP) AS processed_timestamp",
        "'[]' AS sample",
        "CAST(array() AS ARRAY<STRING>) AS macros",
    ).createOrReplaceTempView("clean_data")


def _run(spark: SparkSession, collector: str) -> list[dict]:
    return cast(Callable[[datetime], list[dict]], _task(spark)[collector])(_NOW)


def test_activity_publishes_the_six_usage_gauges_from_silver(spark: SparkSession) -> None:
    _silver(spark, ("mobile_a", "ada", 30), ("mobile_a", "ada", 3000), ("logger_b", None, 3000))

    records = _run(spark, "collect_activity")

    assert {record["namespace"] for record in records} == {USAGE_NAMESPACE}
    assert {record["metric"]: record["value"] for record in records} == {
        MEASUREMENTS_24H_METRIC: 1,
        MEASUREMENTS_7D_METRIC: 3,
        ACTIVE_DEVICES_7D_METRIC: 1,
        ACTIVE_DEVICES_30D_METRIC: 1,
        ACTIVE_EXPERIMENTS_7D_METRIC: 1,
        ACTIVE_CONTRIBUTORS_7D_METRIC: 1,
    }


def test_device_silence_publishes_the_count_and_the_roster_it_counted(spark: SparkSession) -> None:
    _silver(spark, ("quiet", None, 180), ("publishing", None, 5))
    spark.createDataFrame(
        [], "client_id STRING, last_event_type STRING, last_event_at TIMESTAMP"
    ).createOrReplaceTempView("device_last_activity")

    count, roster = _run(spark, "collect_device_silence")

    assert (count["metric"], count["value"]) == (SILENT_DEVICES_METRIC, 1)
    assert (roster["detail"], roster["total"]) == (SILENT_DEVICES_DETAIL, 1)
    assert roster["rows"][0]["client_id"] == "quiet"
    assert roster["rows"][0]["silent_for_minutes"] == 180


def test_device_silence_counts_every_silent_device_and_collects_only_the_roster(spark: SparkSession) -> None:
    _silver(spark, ("an_hour", None, 90), ("a_day", None, 1500), ("three_hours", None, 180))
    spark.createDataFrame(
        [], "client_id STRING, last_event_type STRING, last_event_at TIMESTAMP"
    ).createOrReplaceTempView("device_last_activity")
    task = _task(spark)
    task["MAX_DETAIL_ROWS"] = 2

    count, roster = task["collect_device_silence"](_NOW)

    assert count["value"] == 3
    assert roster["total"] == 3
    assert [row["client_id"] for row in roster["rows"]] == ["a_day", "three_hours"]
    assert "silent_devices" not in roster["rows"][0]


def test_device_silence_publishes_a_zero_and_an_empty_roster_when_no_device_is_silent(
    spark: SparkSession,
) -> None:
    _silver(spark, ("publishing", None, 5))
    spark.createDataFrame(
        [], "client_id STRING, last_event_type STRING, last_event_at TIMESTAMP"
    ).createOrReplaceTempView("device_last_activity")

    count, roster = _run(spark, "collect_device_silence")

    assert count["value"] == 0
    assert (roster["rows"], roster["total"], roster["truncated"]) == ([], 0, False)


def test_ingest_quality_publishes_the_bad_share_as_a_percentage_with_its_reasons(spark: SparkSession) -> None:
    _silver(spark, ("mobile_a", "ada", 30))
    spark.sql("""
        SELECT IF(parsed, named_struct('topic', 't', 'timestamp', current_timestamp(), 'device_id', 'd'), NULL)
                 AS parsed_data,
               'exp-1' AS experiment_id,
               current_timestamp() - INTERVAL 1 HOUR AS ingestion_timestamp
        FROM VALUES (true), (true), (false) AS t(parsed)
    """).createOrReplaceTempView("raw_data")

    share, reasons = _run(spark, "collect_ingest_quality")

    assert (share["metric"], share["value"], share["unit"]) == (
        INGEST_BAD_PAYLOAD_RATE_METRIC,
        33.33,
        "Percent",
    )
    assert reasons["detail"] == INGEST_QUALITY_DETAIL
    assert reasons["rows"][0]["unparseable_rows"] == 1
    assert reasons["rows"][0]["ingested_rows"] == 3


def _progress(name: str, duration: int) -> str:
    return (
        "26/11/03 11:00:18 INFO ProgressReporter: [queryId = 405ab] [batchId = 1] Streaming query made progress: {\n"
        f'  "name" : "{name}",\n  "batchDuration" : {duration}\n}}\n'
    )


def test_flow_batches_publish_the_p95_of_a_flow_with_batches_and_none_for_an_idle_one(
    spark: SparkSession, tmp_path: Path
) -> None:
    driver = tmp_path / "centrum" / "1103-100000-aaaaaaaa" / "driver"
    driver.mkdir(parents=True)
    (driver / "stdout").write_text("")
    with gzip.open(driver / "log4j-2026-11-03-11.log.gz", "wt", encoding="utf-8") as log:
        log.write(
            _progress("__materialization_mat_raw_data_1", 2_000)
            + _progress("__materialization_mat_raw_data_1", 4_000)
        )
    task = _task(spark)
    task["PIPELINE_LOGS_PATH"] = str(tmp_path)

    records = task["collect_flow_batches"](_NOW)

    p95 = {
        record["dimensions"]["Flow"]: record["value"]
        for record in records
        if record.get("metric") == FLOW_BATCH_P95_METRIC
    }
    assert p95 == {"raw_data": 4.0}
