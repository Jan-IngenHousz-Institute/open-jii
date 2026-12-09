"""Ingest quality: each reason a row is dropped or kept damaged is counted once, and device
status messages are counted apart from bad rows."""

from __future__ import annotations

from collections.abc import Iterator

import pytest
from openjii.heartbeat import ingest_quality_sql
from pyspark.sql import SparkSession

pytestmark = pytest.mark.spark

_TOPIC = "experiment/data_ingest/v1/exp-1/multispeq/v1.0/dev-1/protocol-1"
_STATUS_TOPIC = "experiment/data_ingest/v1/exp-1/ambyte/v1/03:25:07:04/status"

_BRONZE = f"""
    SELECT
      IF(parsed, named_struct('topic', topic, 'timestamp', ts, 'device_id', device_id), NULL) AS parsed_data,
      experiment_id,
      current_timestamp() - age AS ingestion_timestamp
    FROM VALUES
      (true, '{_TOPIC}', current_timestamp(), 'dev-1', 'exp-1', INTERVAL 1 HOUR),
      (true, '{_STATUS_TOPIC}', NULL, '03:25:07:04', 'exp-1', INTERVAL 1 HOUR),
      (true, 'experiment/data_ingest/v1/exp-1', NULL, 'dev-2', 'exp-1', INTERVAL 1 HOUR),
      (true, '{_TOPIC}', current_timestamp(), NULL, 'exp-1', INTERVAL 1 HOUR),
      (false, NULL, NULL, NULL, '', INTERVAL 1 HOUR),
      (true, 'stray/topic', current_timestamp(), 'dev-1', '', INTERVAL 1 HOUR),
      (true, 'experiment/data_ingest/v1/exp-1', NULL, 'dev-2', 'exp-1', INTERVAL 2 DAYS)
    AS t(parsed, topic, ts, device_id, experiment_id, age)
"""

_SILVER = """
    SELECT
      sample,
      IF(has_macros, array(named_struct('id', 'm', 'name', 'm', 'filename', 'm')),
         CAST(array() AS ARRAY<STRUCT<id: STRING, name: STRING, filename: STRING>>)) AS macros,
      current_timestamp() - age AS processed_timestamp
    FROM VALUES
      ('[{"macros": ["m"]}]', true, INTERVAL 1 HOUR),
      ('{"co2": 412}', false, INTERVAL 1 HOUR),
      ('{"macros": ["m"], "co2": 412}', false, INTERVAL 1 HOUR),
      ('{"macros": ["m"]}', true, INTERVAL 1 HOUR),
      ('{"macros": ["m"]}', false, INTERVAL 2 DAYS)
    AS t(sample, has_macros, age)
"""


@pytest.fixture
def tables(spark: SparkSession) -> Iterator[tuple[str, str]]:
    spark.sql(_BRONZE).createOrReplaceTempView("raw_data")
    spark.sql(_SILVER).createOrReplaceTempView("clean_data")

    yield "raw_data", "clean_data"

    spark.catalog.dropTempView("raw_data")
    spark.catalog.dropTempView("clean_data")


def test_each_reason_is_counted_and_status_messages_are_not_bad_rows(
    spark: SparkSession, tables: tuple[str, str]
) -> None:
    row = spark.sql(ingest_quality_sql(*tables)).first()
    assert row is not None

    assert row.asDict() == {
        "ingested_rows": 6,
        "unparseable_rows": 1,
        "unroutable_rows": 2,
        "missing_timestamp_rows": 1,
        "missing_device_id_rows": 1,
        "status_message_rows": 1,
        "unread_macro_rows": 1,
        "bad_rows": 5,
        "bad_rate": 5 / 6,
    }


def test_a_window_with_no_ingest_has_no_bad_share(spark: SparkSession, tables: tuple[str, str]) -> None:
    row = spark.sql(ingest_quality_sql(*tables, hours=0)).first()
    assert row is not None

    assert row["ingested_rows"] == 0
    assert row["bad_rate"] == 0
