"""Silver keeps out the rows it cannot use with filters inside its flows.

A filter belongs to one flow, where the expectation it replaced belonged to the table. A new writer
into clean_data that leaves the filter out works without failing anything, so only this check
notices, wherever the writer lives and whatever it is registered through.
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

_PIPELINES = Path(__file__).parents[2] / "src/pipelines"
_SILVER = _PIPELINES / "centrum/silver"
_CLEAN_DATA = _SILVER / "clean_data.py"
_SILVER_TARGETS = ("SILVER_TABLE", "SILVER_TABLE_DEFAULT", "'clean_data'")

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

_UNFILTERED_BACKFILL = """
from pyspark import pipelines as dp

backfill_api = dp


@backfill_api.append_flow(target=SILVER_TABLE, once=True)
def backfill_clean_data():
    return spark.read.table("old_measurements")
"""


def _names_silver(call: ast.Call) -> bool:
    """Whether the call registers something under silver's name, as a flow's target or a table's name."""
    return any(
        keyword.arg in ("target", "name") and ast.unparse(keyword.value) in _SILVER_TARGETS
        for keyword in call.keywords
    )


def _silver_registrations(notebooks: list[Path]) -> set[Path]:
    """The notebooks that register a table or a flow under silver's name, through any call."""
    return {
        notebook
        for notebook in notebooks
        for node in ast.walk(ast.parse(notebook.read_text()))
        if isinstance(node, ast.Call) and _names_silver(node)
    }


def _silver_flows(notebook: Path) -> list[ast.FunctionDef]:
    """The functions, at any depth, that a decorator registers as a flow into silver."""
    return [
        node
        for node in ast.walk(ast.parse(notebook.read_text()))
        if isinstance(node, ast.FunctionDef)
        and any(
            isinstance(decorator, ast.Call) and _names_silver(decorator) for decorator in node.decorator_list
        )
    ]


def _returns_filtered(flow: ast.FunctionDef) -> bool:
    """Whether the flow returns, and every return goes through the timestamp filter."""
    returned = [node.value for node in ast.walk(flow) if isinstance(node, ast.Return)]
    return bool(returned) and all(
        isinstance(value, ast.Call) and ast.unparse(value.func) == "_with_timestamp" for value in returned
    )


def _unfiltered(flows: list[ast.FunctionDef]) -> list[str]:
    return [flow.name for flow in flows if not _returns_filtered(flow)]


def test_only_the_silver_notebook_writes_to_clean_data() -> None:
    assert _silver_registrations(sorted(_PIPELINES.rglob("*.py"))) == {_CLEAN_DATA}


def test_every_flow_into_clean_data_returns_through_the_timestamp_filter() -> None:
    flows = _silver_flows(_CLEAN_DATA)

    assert {flow.name for flow in flows} == {"clean_data", "clean_data_large_iot"}
    assert _unfiltered(flows) == []

    # The table's declaration and one decorator per flow: a flow registered by a plain call would
    # name silver once more without being a decorated function.
    registrations = [
        node
        for node in ast.walk(ast.parse(_CLEAN_DATA.read_text()))
        if isinstance(node, ast.Call) and _names_silver(node)
    ]
    assert len(registrations) == len(flows) + 1


def test_a_writer_in_another_notebook_is_found_whatever_registers_it(tmp_path: Path) -> None:
    sibling = tmp_path / "backfill.py"
    sibling.write_text(_UNFILTERED_BACKFILL)

    assert _silver_registrations([_CLEAN_DATA, sibling]) == {_CLEAN_DATA, sibling}
    assert _unfiltered(_silver_flows(sibling)) == ["backfill_clean_data"]


def test_a_flow_that_returns_nothing_is_not_taken_as_filtered(tmp_path: Path) -> None:
    notebook = tmp_path / "clean_data.py"
    notebook.write_text(
        "@dlt.append_flow(target=SILVER_TABLE)\ndef clean_data_large_iot():\n    _with_timestamp(large_iot_clean)\n"
    )

    assert _unfiltered(_silver_flows(notebook)) == ["clean_data_large_iot"]


@pytest.mark.spark
def test_the_timestamp_filter_drops_a_measurement_without_one(spark: SparkSession) -> None:
    function = next(
        node
        for node in ast.parse(_CLEAN_DATA.read_text()).body
        if isinstance(node, ast.FunctionDef) and node.name == "_with_timestamp"
    )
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
