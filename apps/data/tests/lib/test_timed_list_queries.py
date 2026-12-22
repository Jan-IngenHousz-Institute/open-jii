"""Execute the backend's generated timed-list SQL on the warehouse's Spark engine."""

import json
from pathlib import Path

import pytest

pytestmark = pytest.mark.spark
QUERIES = json.loads((Path(__file__).parents[1] / "fixtures/timed-list-queries.json").read_text())


def test_timed_list_points(spark):
    """Filters precede expansion; list times, scalar rows and second-table values stay independent."""
    result = [list(row) for row in spark.sql(QUERIES["full"]).collect()]
    assert result[::-1] == QUERIES["expected"]


def test_timed_list_cap_and_count(spark):
    """The four parents and the newest reading fit. Missing times use no space."""
    result = [list(row) for row in spark.sql(QUERIES["capped"]).collect()]
    assert result[::-1] == QUERIES["expected"][-5:]
    assert spark.sql(QUERIES["count"]).first()["total"] == len(QUERIES["expected"])


def test_without_x(spark):
    """Keep all phi2 parents and only the two newest trace readings."""
    rows = spark.sql(QUERIES["withoutX"]).collect()[::-1]
    assert [row.phi2 for row in rows if row[1] == ""] == [10, 20, 30]
    assert [row[2] for row in rows if row[1] == "trace"] == [2, 3]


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
    rows = result.collect()[::-1]
    assert [row.ordinary for row in rows if row.x == "2" and row[3] == ""] == [42, 44]
    assert len(rows) == 9


def test_timed_list_equal_times(spark):
    """The newest suffix retains the original list position when timestamps tie."""
    result = spark.sql(QUERIES["tied"])
    assert result.columns == [
        "__openjii_reading_series",
        "__openjii_reading_time",
        "__openjii_reading_value",
    ]
    assert [list(row) for row in result.collect()] == [["burst", 2, 20], ["burst", 1, 10]]


@pytest.mark.parametrize("query", ["daysCapped", "dateCapped"])
def test_newest_window(spark, query):
    """The latest day retains the joined scalar and both lists, even at identical times."""
    full = spark.sql(QUERIES["days"]).collect()
    capped = spark.sql(QUERIES[query]).collect()
    assert capped == full[:4]
    assert [(row.id, row.ordinary, row[2]) for row in capped[::-1]] == [
        (2, 20, "leaf's"),
        (3, 30, ""),
        (3, 30, "burst"),
        (3, 30, "leaf's"),
    ]
    assert spark.sql(QUERIES["daysCount"]).first()["total"] == len(full) == 9


def test_unselected_double(spark):
    """Descending height puts NaN first in chart order, outside the newest two rows."""
    assert [row[2] for row in spark.sql(QUERIES["nan"]).collect()] == [20, 30]
