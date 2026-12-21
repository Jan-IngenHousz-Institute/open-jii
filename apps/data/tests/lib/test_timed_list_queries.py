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
