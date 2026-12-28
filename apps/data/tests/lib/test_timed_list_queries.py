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


def test_numeric_parent_window(spark):
    """Two places at the limit for two parents and their two readings."""
    epoch = [1798761600000, 1798848000000]
    later = [253402300800001, 253402300800002]

    def read(xs, kind="DOUBLE", times=epoch):
        values = ", ".join(f"({i}, {x}, {t}L)" for i, (x, t) in enumerate(zip(xs, times, strict=True), 1))
        sql = f"WITH parent_values(id, x, t) AS (VALUES {values}) " + QUERIES["parents"][kind]
        rows = spark.sql(sql).collect()[::-1]
        if kind in {"BIGINT", "DOUBLE", "DECIMAL(20,2)"}:
            for row in rows:
                assert row["__openjii_reading_parent_x"] == (xs[row.id - 1] if row[1] == "" else None)
        else:
            assert "__openjii_reading_parent_x" not in rows[0]
        return [(row.id, row[1]) for row in rows]

    twin = read(epoch, "TIMESTAMP")
    assert twin == [(2, ""), (2, "burst")]
    for kind in ["BIGINT", "DOUBLE", "DECIMAL(20,2)"]:
        assert read(epoch, kind) == twin
    assert read(["NULL", "double('NaN')"]) == [(1, "burst"), (2, "burst")]
    assert read(["'2027-01-01'", "'2027-01-02'"], "STRING") == [(1, ""), (2, "")]
    assert read([1, 2]) == [(1, ""), (2, "")]
    assert read([10, epoch[1]]) == [(2, "burst"), (1, "")]
    assert read([946684800000, 253402300799999], times=later) == [(1, "burst"), (2, "burst")]
    assert read([946684799999, 253402300800000], times=later) == [(1, ""), (2, "")]


@pytest.mark.parametrize("zone", ["UTC", "America/Los_Angeles", "Asia/Tokyo"])
@pytest.mark.parametrize("query", ["date", "ntz"])
def test_wall_clock_parent(spark, zone, query):
    """The Jan 2 parent falls between readings one millisecond either side of midnight UTC."""
    session = spark.newSession()
    session.conf.set("spark.sql.session.timeZone", zone)
    values = """WITH parent_values(id, x, t) AS (VALUES
        (1, '2027-01-01', 1798847999999L),
        (2, '2027-01-02', 1798848000001L)) """
    rows = session.sql(values + QUERIES[query]).collect()
    assert [(row.id, row[1]) for row in rows] == [(2, "burst"), (2, "")]

    rows = session.sql(values + QUERIES[query + "Desc"]).collect()
    keys = [(row.id, row[1], row["__openjii_reading_parent_time"]) for row in rows]
    assert keys == [(2, "burst", None), (2, "", 1798848000000)]


def test_finite_readings(spark):
    assert [list(row) for row in spark.sql(QUERIES["gaps"]).collect()] == [["burst", 100, None]]
    assert spark.sql(QUERIES["gapCount"]).first()["total"] == 2
