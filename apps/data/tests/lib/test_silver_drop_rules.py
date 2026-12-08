"""Silver keeps out the rows it cannot use with filters inside its flows.

A filter belongs to one flow, so a new flow into clean_data that leaves it out works without
failing anything, and only this check notices.
"""

from __future__ import annotations

import ast
import importlib.util
import types
from pathlib import Path
from typing import Any

import pytest
from pyspark.sql import SparkSession
from pyspark.sql import functions as F

_SILVER = Path(__file__).parents[2] / "src/pipelines/centrum/silver"
_CLEAN_DATA = _SILVER / "clean_data.py"

_LIFECYCLE_EVENTS = """
    SELECT *, CAST(NULL AS STRING) AS disconnectReason, current_timestamp() AS ingestion_timestamp
    FROM VALUES
      ('c1', 'connected', 1765000000000, 's1'),
      ('c1', 'connected', 1765000000000, 's1'),
      ('c1', 'disconnected', 1765000060000, 's1'),
      (CAST(NULL AS STRING), 'connected', 1765000000000, 's2'),
      ('c2', 'connected', CAST(NULL AS BIGINT), 's3'),
      ('c3', 'subscribed', 1765000000000, 's4'),
      ('c4', CAST(NULL AS STRING), 1765000000000, 's5')
    AS t(clientId, eventType, timestamp, sessionIdentifier)
"""


def _functions(notebook: Path) -> list[ast.FunctionDef]:
    return [node for node in ast.parse(notebook.read_text()).body if isinstance(node, ast.FunctionDef)]


def _is_flow(function: ast.FunctionDef) -> bool:
    return any(
        isinstance(decorator, ast.Call) and ast.unparse(decorator.func) == "dlt.append_flow"
        for decorator in function.decorator_list
    )


def test_every_flow_into_clean_data_returns_through_the_timestamp_filter() -> None:
    flows = [function for function in _functions(_CLEAN_DATA) if _is_flow(function)]
    assert flows

    for flow in flows:
        returned = [node.value for node in ast.walk(flow) if isinstance(node, ast.Return)]
        assert returned

        for value in returned:
            assert isinstance(value, ast.Call)
            assert ast.unparse(value.func) == "_with_timestamp"


@pytest.mark.spark
def test_the_timestamp_filter_drops_a_measurement_without_one(spark: SparkSession) -> None:
    function = next(node for node in _functions(_CLEAN_DATA) if node.name == "_with_timestamp")
    namespace: dict[str, Any] = {"F": F}
    exec(compile(ast.Module(body=[function], type_ignores=[]), str(_CLEAN_DATA), "exec"), namespace)

    measurements = spark.sql("""
        SELECT * FROM VALUES
          ('m1', TIMESTAMP'2026-12-01 10:00:00'),
          ('m2', CAST(NULL AS TIMESTAMP))
        AS t(id, timestamp)
    """)

    assert [row.id for row in namespace["_with_timestamp"](measurements).collect()] == ["m1"]


@pytest.mark.spark
def test_lifecycle_events_keep_one_of_each_complete_connect_and_disconnect(
    spark: SparkSession, fake_dlt: types.ModuleType, monkeypatch: pytest.MonkeyPatch
) -> None:
    # A streaming read of a table gives the same rows as a batch read of it.
    monkeypatch.setattr(fake_dlt, "read_stream", lambda name: spark.sql(_LIFECYCLE_EVENTS))
    spec = importlib.util.spec_from_file_location(
        "silver_lifecycle", _SILVER / "clean_device_lifecycle_events.py"
    )
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)

    events = module.clean_device_lifecycle_events().select("client_id", "event_type").collect()

    assert {tuple(event) for event in events} == {("c1", "connected"), ("c1", "disconnected")}
    assert len(events) == 2
