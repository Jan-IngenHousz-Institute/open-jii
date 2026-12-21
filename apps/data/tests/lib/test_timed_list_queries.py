"""Execute the backend's generated timed-list SQL on the warehouse's Spark engine."""

import json
from pathlib import Path

import pytest

pytestmark = pytest.mark.spark
QUERIES = json.loads((Path(__file__).parents[1] / "fixtures/timed-list-queries.json").read_text())


def test_timed_list_points(spark):
    """Filters precede expansion; list times, scalar rows and second-table values stay independent."""
    result = [list(row) for row in spark.sql(QUERIES["full"]).collect()]
    assert result == QUERIES["expected"]


def test_timed_list_cap_and_count(spark):
    """The missing time uses no space in either the first five points or the total."""
    result = [list(row) for row in spark.sql(QUERIES["capped"]).collect()]
    assert result == QUERIES["expected"][:5]
    assert spark.sql(QUERIES["count"]).first()["total"] == len(QUERIES["expected"])


def test_timed_list_contributor_sort(spark):
    """The contributor's nested id and the row id remain separate, private sort keys."""
    result = spark.sql(QUERIES["contributor"])
    assert result.columns == [
        "x",
        "ordinary",
        "second.value",
        "__openjii_reading_series",
        "__openjii_reading_time",
        "__openjii_reading_value",
    ]
    rows = result.collect()
    assert [row.ordinary for row in rows if row.x == "2"] == [42, 44]
    assert len(rows) == 4


def test_timed_list_equal_times(spark):
    """The lower parent id wins with no X, then list order wins even when values decrease."""
    result = spark.sql(QUERIES["tied"])
    assert result.columns == [
        "__openjii_reading_series",
        "__openjii_reading_time",
        "__openjii_reading_value",
    ]
    assert [list(row) for row in result.collect()] == [["burst", 1, 40], ["burst", 1, 30]]
