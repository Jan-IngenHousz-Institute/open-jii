"""Silent devices, each judged against its own publish rhythm."""

from __future__ import annotations

from collections.abc import Iterator

import pytest
from openjii.heartbeat import silent_devices_sql, silent_roster_sql
from pyspark.sql import SparkSession

pytestmark = pytest.mark.spark

_HOUR = 3600
_DAY = 24 * _HOUR

# client_id, seconds since it measured, seconds since the row arrived
_ARRIVALS = [
    ("steady", 1500, 1500),
    ("steady", 900, 900),
    ("steady", 300, 300),
    ("fast_then_quiet", 2 * _HOUR + 20, 2 * _HOUR + 20),
    ("fast_then_quiet", 2 * _HOUR + 10, 2 * _HOUR + 10),
    ("fast_then_quiet", 2 * _HOUR, 2 * _HOUR),
    ("daily", 30 * _HOUR + 2 * _DAY, 30 * _HOUR + 2 * _DAY),
    ("daily", 30 * _HOUR + _DAY, 30 * _HOUR + _DAY),
    ("daily", 30 * _HOUR, 30 * _HOUR),
    ("daily_then_quiet", 6 * _DAY, 6 * _DAY),
    ("daily_then_quiet", 5 * _DAY, 5 * _DAY),
    ("daily_then_quiet", 4 * _DAY, 4 * _DAY),
    ("measured_once", 3 * _HOUR, 3 * _HOUR),
    ("clock_ahead", -_DAY, 3 * _HOUR),
    ("left_last_month", 40 * _DAY, 40 * _DAY),
    (None, 3 * _HOUR, 3 * _HOUR),
]

_LAST_ACTIVITY = """
    SELECT client_id, last_event_type, current_timestamp() - INTERVAL 1 HOUR AS last_event_at
    FROM VALUES ('fast_then_quiet', 'connected'), ('measured_once', 'disconnected')
    AS t(client_id, last_event_type)
"""


@pytest.fixture
def tables(spark: SparkSession) -> Iterator[tuple[str, str]]:
    spark.createDataFrame(_ARRIVALS, "client_id STRING, measured_ago INT, arrived_ago INT").selectExpr(
        "client_id",
        "CAST(current_timestamp() - make_interval(0, 0, 0, 0, 0, 0, measured_ago) AS TIMESTAMP) AS timestamp",
        "CAST(current_timestamp() - make_interval(0, 0, 0, 0, 0, 0, arrived_ago) AS TIMESTAMP) AS processed_timestamp",
    ).createOrReplaceTempView("clean_data")
    spark.sql(_LAST_ACTIVITY).createOrReplaceTempView("device_last_activity")

    yield "clean_data", "device_last_activity"

    spark.catalog.dropTempView("clean_data")
    spark.catalog.dropTempView("device_last_activity")


def test_a_device_is_silent_past_three_of_its_own_intervals_and_never_inside_the_hour(
    spark: SparkSession, tables: tuple[str, str]
) -> None:
    silent = [row.asDict() for row in spark.sql(silent_devices_sql(*tables)).collect()]

    # Longest quiet first. A daily logger is fine thirty hours on and silent after four days, a
    # ten-second logger is silent after two hours, and one measurement is judged by the hour alone.
    assert [
        (row["client_id"], row["silent_for_minutes"], row["median_interval_seconds"]) for row in silent
    ] == [
        ("daily_then_quiet", 4 * 24 * 60, _DAY),
        ("measured_once", 180, None),
        ("fast_then_quiet", 120, 10),
    ]


def test_the_roster_says_whether_the_broker_still_shows_the_device_connected(
    spark: SparkSession, tables: tuple[str, str]
) -> None:
    silent = {row["client_id"]: row for row in spark.sql(silent_devices_sql(*tables)).collect()}

    assert silent["fast_then_quiet"]["silent_while_connected"] is True
    assert silent["measured_once"]["silent_while_connected"] is False
    # No lifecycle event at all reads as not connected, with no time for it.
    assert silent["daily_then_quiet"]["silent_while_connected"] is False
    assert silent["daily_then_quiet"]["last_event_at"] is None


def test_the_roster_carries_the_whole_count_on_the_longest_quiet_rows(
    spark: SparkSession, tables: tuple[str, str]
) -> None:
    everyone = spark.sql(silent_devices_sql(*tables)).collect()

    roster = spark.sql(silent_roster_sql(*tables, limit=2)).collect()

    assert len(everyone) > 2
    assert [row["client_id"] for row in roster] == [row["client_id"] for row in everyone[:2]]
    assert {row["silent_devices"] for row in roster} == {len(everyone)}
