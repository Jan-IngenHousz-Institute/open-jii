"""The usage gauges, from silver rows shaped like the real table."""

from __future__ import annotations

from collections.abc import Iterator

import pytest
from openjii.heartbeat import activity_sql
from pyspark.sql import SparkSession

pytestmark = pytest.mark.spark

_SILVER = """
    SELECT experiment_id, user_id, device_id,
           CAST(current_timestamp() - make_interval(0, 0, 0, 0, hours_ago) AS TIMESTAMP) AS timestamp
    FROM VALUES
      ('exp-1', 'ada', 'sensor-1', 2),
      ('exp-1', 'ada', 'sensor-1', 30),
      ('exp-2', 'ben', 'sensor-2', 72),
      ('exp-2', CAST(NULL AS STRING), 'logger-1', 100),
      ('exp-3', 'cy', 'sensor-3', 480),
      ('exp-4', 'di', 'sensor-4', 960),
      ('exp-5', 'ed', 'sensor-5', -5)
    AS t(experiment_id, user_id, device_id, hours_ago)
"""


@pytest.fixture
def silver(spark: SparkSession) -> Iterator[str]:
    spark.sql(_SILVER).createOrReplaceTempView("clean_data")

    yield "clean_data"

    spark.catalog.dropTempView("clean_data")


def test_counts_each_window_by_measurement_time(spark: SparkSession, silver: str) -> None:
    row = spark.sql(activity_sql(silver)).first()
    assert row is not None

    # sensor-4 measured forty days ago and sensor-5's clock is ahead, so neither counts anywhere.
    # A logger's rows have no person, so it adds a device and no contributor.
    assert row.asDict() == {
        "measurements_24h": 1,
        "measurements_7d": 4,
        "experiments_7d": 2,
        "contributors_7d": 2,
        "devices_7d": 3,
        "devices_30d": 4,
    }


def test_an_empty_table_counts_nothing(spark: SparkSession, silver: str) -> None:
    spark.sql(f"SELECT * FROM {silver} WHERE false").createOrReplaceTempView("clean_data")

    row = spark.sql(activity_sql(silver)).first()
    assert row is not None

    assert set(row.asDict().values()) == {0}
