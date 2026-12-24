"""Databricks spend per component and window, priced from billing tables shaped like Databricks' own."""

from __future__ import annotations

import re
from collections.abc import Iterator
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

import pytest
from openjii.heartbeat import (
    cost_components,
    cost_windows,
    cost_windows_sql,
    daily_cost_sql,
    percent_of_spend_limit,
    spend_limit_due,
    spend_limits,
    weekly_measurements_sql,
)
from pyspark.sql import SparkSession

CENTRUM = "7462573d-253f-4231-bfde-e97cbf3b2c61"
WAREHOUSE = "6d376c659d26eb41"
NAMED = {"centrum": {"dlt_pipeline_id": CENTRUM}, "warehouse": {"warehouse_id": WAREHOUSE}}

# A Tuesday: yesterday is the 26th, the latest complete week 19 to 25 October.
RUN = datetime(2026, 10, 27, 6, 0, tzinfo=timezone.utc)

# This workspace (w1) runs the named components; w2 is another environment in the same account.
_USAGE = f"""
    SELECT workspace_id, 'SKU' AS sku_name, 'AWS' AS cloud, 'DBU' AS usage_unit,
           CAST(usage_date AS TIMESTAMP) + INTERVAL 1 HOUR AS usage_end_time,
           usage_date, usage_quantity,
           named_struct('dlt_pipeline_id', pipeline, 'warehouse_id', warehouse, 'job_id', job,
                        'ai_gateway', named_struct('endpoint_name', CAST(NULL AS STRING))) AS usage_metadata,
           product AS billing_origin_product
    FROM VALUES
      ('w1', DATE'2026-10-26', 10.0D, '{CENTRUM}', NULL, NULL, 'DLT'),
      ('w1', DATE'2026-10-20', 4.0D, '{CENTRUM}', NULL, NULL, 'DLT'),
      ('w1', DATE'2026-10-03', 2.0D, NULL, '{WAREHOUSE}', NULL, 'SQL'),
      ('w1', DATE'2026-09-15', 6.0D, NULL, NULL, '1071040272133451', 'JOBS'),
      ('w1', DATE'2026-09-28', 8.0D, NULL, NULL, NULL, 'PREDICTIVE_OPTIMIZATION'),
      ('w1', DATE'2026-10-27', 100.0D, '{CENTRUM}', NULL, NULL, 'DLT'),
      ('w1', DATE'2026-08-31', 100.0D, '{CENTRUM}', NULL, NULL, 'DLT'),
      ('w2', DATE'2026-10-26', 100.0D, 'another-pipeline', NULL, NULL, 'DLT'),
      ('w2', DATE'2026-10-26', 100.0D, NULL, NULL, '42', 'JOBS')
    AS t(workspace_id, usage_date, usage_quantity, pipeline, warehouse, job, product)
"""

# The price changed in 2020, so only the newer one applies inside every window.
_PRICES = """
    SELECT 'SKU' AS sku_name, 'AWS' AS cloud, 'DBU' AS usage_unit, price_start_time, price_end_time,
           named_struct('effective_list', named_struct('default', price)) AS pricing
    FROM VALUES
      (TIMESTAMP'2019-01-01 00:00:00', TIMESTAMP'2020-06-01 00:00:00', 9.0D),
      (TIMESTAMP'2020-06-01 00:00:00', CAST(NULL AS TIMESTAMP), 0.5D)
    AS t(price_start_time, price_end_time, price)
"""

_MEASUREMENTS = """
    SELECT timestamp FROM VALUES
      (TIMESTAMP'2026-10-18T23:59:59Z'),
      (TIMESTAMP'2026-10-19T00:00:00Z'),
      (TIMESTAMP'2026-10-22T12:00:00Z'),
      (TIMESTAMP'2026-10-25T23:59:59Z'),
      (TIMESTAMP'2026-10-26T00:00:00Z')
    AS t(timestamp)
"""


@pytest.fixture(scope="module")
def billing(spark: SparkSession) -> Iterator[tuple[str, str]]:
    spark.sql(_USAGE).createOrReplaceTempView("usage")
    spark.sql(_PRICES).createOrReplaceTempView("list_prices")

    yield "usage", "list_prices"

    spark.catalog.dropTempView("usage")
    spark.catalog.dropTempView("list_prices")


_RUNBOOK = Path(__file__).parents[4] / "docs/runbooks/procedures/monthly-cost.md"

# Centrum on the days either side of October, so a month's query that strays past its edges counts them,
# and a model called through the gateway within it.
_MONTH_EDGES = f"""
    SELECT 'w1' AS workspace_id, 'SKU' AS sku_name, 'AWS' AS cloud, 'DBU' AS usage_unit,
           CAST(usage_date AS TIMESTAMP) + INTERVAL 1 HOUR AS usage_end_time,
           usage_date, usage_quantity,
           named_struct('dlt_pipeline_id', pipeline, 'warehouse_id', CAST(NULL AS STRING),
                        'job_id', CAST(NULL AS STRING),
                        'ai_gateway', named_struct('endpoint_name', service)) AS usage_metadata,
           product AS billing_origin_product
    FROM VALUES
      (DATE'2026-09-30', 1000.0D, '{CENTRUM}', NULL, 'DLT'),
      (DATE'2026-11-01', 1000.0D, '{CENTRUM}', NULL, 'DLT'),
      (DATE'2026-10-05', 14.0D, NULL, 'system.ai.gpt-6-1-terra', 'MODEL_SERVING')
    AS t(usage_date, usage_quantity, pipeline, service, product)
"""


def _runbook_month_sql(first_day: str, workspace_id: str, usage: str, prices: str) -> str:
    """The runbook's monthly query as an operator runs it, on the fixture tables."""
    after_marker = _RUNBOOK.read_text().split("<!-- monthly-cost-databricks -->", 1)[1]
    sql = after_marker.split("```sql\n", 1)[1].split("\n```", 1)[0]
    return (
        sql.replace("system.billing.usage", usage)
        .replace("system.billing.list_prices", prices)
        .replace("<first day>", first_day)
        .replace("<workspace id>", workspace_id)
    )


@pytest.mark.spark
def test_the_runbooks_monthly_query_prices_a_month_as_the_heartbeat_does(
    spark: SparkSession, billing: tuple[str, str]
):
    usage, prices = billing
    spark.sql(f"SELECT * FROM {usage} UNION ALL {_MONTH_EDGES}").createOrReplaceTempView("usage_with_edges")
    # Early November, so the heartbeat's whole month before is October.
    november = cost_windows(datetime(2026, 11, 2, 6, 0, tzinfo=timezone.utc))

    try:
        heartbeat = {
            row["component"]: row["previous_month_usd"]
            for row in spark.sql(
                cost_windows_sql(NAMED, "w1", november, "usage_with_edges", prices)
            ).collect()
        }
        runbook = spark.sql(_runbook_month_sql("2026-10-01", "w1", "usage_with_edges", prices)).collect()
    finally:
        spark.catalog.dropTempView("usage_with_edges")

    # Only this workspace's October, so a query that loses its workspace or month bounds fails here.
    assert {(row["product"], row["billed_under"], row["usd"]) for row in runbook} == {
        ("DLT", CENTRUM, 57.0),
        ("SQL", WAREHOUSE, 1.0),
        ("MODEL_SERVING", "system.ai.gpt-6-1-terra", 7.0),
    }
    assert (heartbeat["centrum"], heartbeat["warehouse"]) == (57.0, 1.0)


@pytest.mark.spark
def test_prices_this_workspaces_spend_per_component_in_every_window(
    spark: SparkSession, billing: tuple[str, str]
):
    usage, prices = billing

    rows = spark.sql(cost_windows_sql(NAMED, "w1", cost_windows(RUN), usage, prices)).collect()

    # Today and August are outside every window; w2 is another workspace's spend.
    assert {row["component"]: row.asDict() for row in rows} == {
        "centrum": {
            "component": "centrum",
            "day_usd": 5.0,
            "week_usd": 2.0,
            "month_to_date_usd": 7.0,
            "previous_month_to_date_usd": 0.0,
            "previous_month_usd": 0.0,
        },
        "warehouse": {
            "component": "warehouse",
            "day_usd": 0.0,
            "week_usd": 0.0,
            "month_to_date_usd": 1.0,
            "previous_month_to_date_usd": 0.0,
            "previous_month_usd": 0.0,
        },
        "jobs": {
            "component": "jobs",
            "day_usd": 0.0,
            "week_usd": 0.0,
            "month_to_date_usd": 0.0,
            "previous_month_to_date_usd": 3.0,
            "previous_month_usd": 3.0,
        },
        # The 28th of September is past the same point of the month, so it counts only in full.
        "other": {
            "component": "other",
            "day_usd": 0.0,
            "week_usd": 0.0,
            "month_to_date_usd": 0.0,
            "previous_month_to_date_usd": 0.0,
            "previous_month_usd": 4.0,
        },
    }


@pytest.mark.spark
def test_prices_each_day_its_limit_reads_per_component(spark: SparkSession, billing: tuple[str, str]):
    usage, prices = billing

    rows = spark.sql(daily_cost_sql(NAMED, "w1", cost_windows(RUN), usage, prices)).collect()

    # Yesterday and the 14 days before it: the 12th to the 26th. Today, early October and the other
    # workspace are outside.
    assert {(row["component"], row["usage_date"], float(row["usd"])) for row in rows} == {
        ("centrum", date(2026, 10, 26), 5.0),
        ("centrum", date(2026, 10, 20), 2.0),
    }


@pytest.mark.spark
def test_keeps_job_spend_when_no_named_component_billed_in_the_window(
    spark: SparkSession, billing: tuple[str, str]
):
    usage, prices = billing
    windows = cost_windows(datetime(2026, 9, 29, 6, 0, tzinfo=timezone.utc))

    rows = spark.sql(daily_cost_sql(NAMED, "w1", windows, usage, prices)).collect()

    # From the 14th to the 28th of September only a job run and other usage billed here.
    assert {(row["component"], row["usage_date"], float(row["usd"])) for row in rows} == {
        ("jobs", date(2026, 9, 15), 3.0),
        ("other", date(2026, 9, 28), 4.0),
    }


# The two models Ask openJII calls, as Unity Gateway bills them: the service's full name in the nested
# field, and nothing in the endpoint name Model Serving uses.
_GATEWAY_USAGE = """
    SELECT 'w1' AS workspace_id, 'SKU' AS sku_name, 'AWS' AS cloud, 'DBU' AS usage_unit,
           TIMESTAMP'2026-10-26 01:00:00' AS usage_end_time, DATE'2026-10-26' AS usage_date, usage_quantity,
           named_struct('endpoint_name', CAST(NULL AS STRING),
                        'ai_gateway', named_struct('endpoint_name', service)) AS usage_metadata,
           'MODEL_SERVING' AS billing_origin_product
    FROM VALUES
      (110.0D, 'system.ai.gpt-6-1-terra'),
      (24.0D, 'system.ai.qwen3-embedding-0-6b'),
      (6.0D, 'system.ai.another-model'),
      (2.0D, NULL)
    AS t(usage_quantity, service)
"""


@pytest.mark.spark
@pytest.mark.parametrize("env", ["dev", "prod"])
def test_prices_the_assistants_models_apart_from_other_model_usage(
    spark: SparkSession, billing: tuple[str, str], env: str
):
    _, prices = billing
    env_locals = (Path(__file__).parents[4] / f"infrastructure/env/{env}/locals.tf").read_text()
    models = re.search(r"assistant_models = \{(.*?)\}", env_locals, re.DOTALL)
    field = re.search(r'local\.assistant_models : component => \{ "?([\w.]+)"? = model \}', env_locals)
    assert models is not None and field is not None
    named = {
        component: {field[1]: model} for component, model in re.findall(r'(\w+)\s*= "([^"]+)"', models[1])
    }
    spark.sql(_GATEWAY_USAGE).createOrReplaceTempView("gateway_usage")

    try:
        daily = spark.sql(daily_cost_sql(named, "w1", cost_windows(RUN), "gateway_usage", prices)).collect()
        windows = spark.sql(
            cost_windows_sql(named, "w1", cost_windows(RUN), "gateway_usage", prices)
        ).collect()
    finally:
        spark.catalog.dropTempView("gateway_usage")

    expected = {"assistant": 55.0, "assistant_search": 12.0, "other": 4.0}
    assert {row["component"]: float(row["usd"]) for row in daily} == expected
    assert {row["component"]: row["day_usd"] for row in windows} == expected


def test_sets_each_limit_at_twice_the_usual_day():
    windows = cost_windows(RUN)
    spend = {("centrum", date(2026, 10, 12 + k)): 10.0 for k in range(14)}
    spend[("centrum", date(2026, 10, 26))] = 30.0

    # Usually 10, so the limit is 20 and 30 is 150% of it; a component that spent nothing reads 0.
    assert spend_limits(spend, ["centrum", "jobs"], windows) == {"centrum": 150.0, "jobs": 0.0}


def test_reads_the_14_days_before_yesterday_and_no_others():
    windows = cost_windows(RUN)

    def day(back: int) -> date:
        return windows.yesterday - timedelta(days=back)

    # Each day before yesterday costs ten times how far back it is, so a history shifted a day either
    # way has a different median: with yesterday in it 65, a day further back 85.
    spend = {("centrum", day(back)): 10.0 * back for back in range(1, 15)}
    spend[("centrum", day(0))] = 1.0
    spend[("centrum", day(15))] = 1000.0

    # A median of 75 makes the limit 150, and 1 is 0.67% of it.
    assert spend_limits(spend, ["centrum"], windows) == {"centrum": 0.67}


def test_measures_a_day_only_once_the_billing_tables_have_most_of_it():
    assert not spend_limit_due(datetime(2026, 10, 27, 5, 59, tzinfo=timezone.utc))
    assert spend_limit_due(datetime(2026, 10, 27, 6, 0, tzinfo=timezone.utc))


def test_raises_the_limit_to_the_floor_above_a_component_that_usually_costs_little():
    # Twice 2 is 4, but the limit is at least 10 above the usual: 12.
    assert percent_of_spend_limit(6.0, [2.0] * 14) == 50.0


def test_reads_the_usual_day_as_the_median_so_one_spike_does_not_move_it():
    assert percent_of_spend_limit(90.0, [30.0] * 13 + [300.0]) == 150.0


@pytest.mark.spark
def test_counts_the_measurements_taken_in_the_latest_complete_week(spark: SparkSession):
    spark.sql(_MEASUREMENTS).createOrReplaceTempView("clean_data")

    try:
        row = spark.sql(weekly_measurements_sql("clean_data", cost_windows(RUN))).first()
    finally:
        spark.catalog.dropTempView("clean_data")

    assert row is not None
    assert row["measurements"] == 3


def test_reports_yesterday_the_latest_complete_week_and_the_month_of_yesterday():
    windows = cost_windows(RUN)

    assert windows.yesterday == date(2026, 10, 26)
    assert (windows.week_start, windows.week_end) == (date(2026, 10, 19), date(2026, 10, 26))
    assert (windows.month_start, windows.next_month_start) == (date(2026, 10, 1), date(2026, 11, 1))
    assert (windows.previous_month_start, windows.previous_month_to_date_end) == (
        date(2026, 9, 1),
        date(2026, 9, 27),
    )


def test_stamps_each_window_when_it_closed():
    windows = cost_windows(RUN)

    assert windows.day_closed_at == datetime(2026, 10, 27, tzinfo=timezone.utc)
    assert windows.week_closed_at == datetime(2026, 10, 26, tzinfo=timezone.utc)


def test_closes_the_week_on_the_monday_itself():
    windows = cost_windows(datetime(2026, 10, 26, 0, 30, tzinfo=timezone.utc))

    assert (windows.week_start, windows.week_end) == (date(2026, 10, 19), date(2026, 10, 26))


def test_reports_the_month_just_ended_on_the_first_against_the_whole_month_before():
    windows = cost_windows(datetime(2026, 11, 1, 6, 0, tzinfo=timezone.utc))

    assert (windows.month_start, windows.next_month_start) == (date(2026, 10, 1), date(2026, 11, 1))
    assert windows.previous_month_to_date_end == date(2026, 10, 1)


def test_stops_the_month_before_at_its_own_end_when_it_is_shorter():
    windows = cost_windows(datetime(2027, 3, 31, 6, 0, tzinfo=timezone.utc))

    assert (windows.previous_month_start, windows.previous_month_to_date_end) == (
        date(2027, 2, 1),
        date(2027, 3, 1),
    )


def test_projects_the_month_at_the_pace_of_its_complete_days():
    # 26 days of October at 10 a day, over 31.
    assert cost_windows(RUN).projected(260.0) == 310.0
    # On the 1st the month is complete, and its projection is what it cost.
    assert cost_windows(datetime(2026, 11, 1, 6, 0, tzinfo=timezone.utc)).projected(310.0) == 310.0


def test_splits_spend_into_the_named_components_then_jobs_and_the_rest():
    assert cost_components(NAMED) == ["centrum", "warehouse", "jobs", "other"]
