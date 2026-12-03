"""Run the warehouse battery query against the same capture ties as ClickHouse."""

import json
from pathlib import Path

import pytest
from pyspark.sql import SparkSession
from pyspark.sql import functions as F

pytestmark = pytest.mark.spark
FIXTURES = Path(__file__).parents[1] / "fixtures"


def test_latest_battery_for_equal_capture_times(spark: SparkSession) -> None:
    fixture = json.loads((FIXTURES / "device-battery-ties.json").read_text())
    rows = spark.createDataFrame(
        [(*row[:3], float(row[3]) if row[3] is not None else None) for row in fixture["rows"]],
        "id long, timestamp string, processed_timestamp string, device_battery double",
    )
    rows.withColumns(
        {
            "experiment_id": F.lit("battery-experiment"),
            "client_id": F.lit("battery-client"),
            "device_id": F.lit("battery-device"),
            "timestamp": F.to_timestamp("timestamp"),
            "processed_timestamp": F.to_timestamp("processed_timestamp"),
        }
    ).createOrReplaceTempView("battery_measurements")
    try:
        assert spark.conf.get("spark.sql.ansi.enabled") == "true"
        buckets = spark.sql((FIXTURES / "device-battery-hour.sql").read_text()).collect()
        assert [bucket.latest_battery for bucket in buckets] == fixture["latest"]
        assert [[bucket.sample_count, bucket.reported_count] for bucket in buckets] == fixture["counts"]
    finally:
        spark.catalog.dropTempView("battery_measurements")
