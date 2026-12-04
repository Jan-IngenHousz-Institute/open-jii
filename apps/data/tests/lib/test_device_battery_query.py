"""Run the warehouse battery query against the same capture ties as ClickHouse."""

import json
from pathlib import Path

import pytest
from pyspark.sql import SparkSession
from pyspark.sql import functions as F

pytestmark = pytest.mark.spark
FIXTURES = Path(__file__).parents[1] / "fixtures"


def test_silver_battery_before_gold_has_arrived(spark: SparkSession) -> None:
    fixture = json.loads((FIXTURES / "device-battery-ties.json").read_text())
    rows = spark.createDataFrame(
        [
            (*row[:3], float(row[3]) if row[3] is not None else None, i)
            for i, row in enumerate(fixture["rows"])
        ],
        "id long, timestamp string, processed_timestamp string, device_battery double, commit_version long",
    )
    rows.withColumns(
        {
            "experiment_id": F.lit("battery-experiment"),
            "client_id": F.lit("battery-client"),
            "device_id": F.lit("battery-device"),
            "device_version": F.lit("1"),
            "timestamp": F.to_timestamp("timestamp"),
            "processed_timestamp": F.to_timestamp("processed_timestamp"),
        }
    ).withColumn("_metadata", F.struct(F.col("commit_version").alias("row_commit_version"))).drop(
        "commit_version"
    ).createOrReplaceTempView("battery_measurements")
    spark.table("battery_measurements").limit(0).createOrReplaceTempView("gold_measurements")
    try:
        assert spark.conf.get("spark.sql.ansi.enabled") == "true"
        buckets = spark.sql(
            (FIXTURES / "device-battery-hour.sql").read_text(),
            args={
                "thingName": "battery-client",
                "from": "2026-10-19 00:00:00",
                "to": "2026-10-19 23:59:59",
            },
        ).collect()
        assert [bucket.latest_battery for bucket in buckets] == fixture["latest"]
        assert [[bucket.sample_count, bucket.reported_count] for bucket in buckets] == fixture["counts"]
    finally:
        spark.catalog.dropTempView("battery_measurements")
        spark.catalog.dropTempView("gold_measurements")
