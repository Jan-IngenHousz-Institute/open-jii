"""The tables of distinct keys and the lifecycle archive wait between updates.

A streaming update commits to its table and lists its checkpoint whether or not it adds a row, and
the tables of distinct keys gain a row a few times a day. The archive table lists every archived
event on each update. One that drops its setting falls back to Databricks' few seconds and works
without failing anything, so only this check notices.
"""

from __future__ import annotations

import ast
from pathlib import Path

import pytest

_PIPELINES = Path(__file__).parents[2] / "src/pipelines"
_NOTEBOOKS = (
    "centrum/gold/bridge_experiment_contributor.py",
    "centrum/gold/bridge_experiment_device.py",
    "centrum/gold/experiment_device_keys.py",
    "centrum/gold/experiment_raw_data_schemas.py",
    "macros/experiment_macro_data_schemas.py",
)


def _trigger_interval(notebook: Path) -> ast.expr | None:
    """What the notebook's table declaration sets as its trigger interval."""
    for node in ast.walk(ast.parse(notebook.read_text())):
        if not (
            isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute) and node.func.attr == "table"
        ):
            continue

        for keyword in node.keywords:
            if keyword.arg == "spark_conf" and isinstance(keyword.value, ast.Dict):
                settings = dict(zip(map(ast.unparse, keyword.value.keys), keyword.value.values, strict=True))
                return settings.get("'pipelines.trigger.interval'")

    return None


@pytest.mark.parametrize("notebook", _NOTEBOOKS)
def test_waits_the_distinct_keys_interval(notebook: str) -> None:
    interval = _trigger_interval(_PIPELINES / notebook)

    assert isinstance(interval, ast.Name)
    assert interval.id == "DISTINCT_KEYS_TRIGGER_INTERVAL"


def test_the_lifecycle_archive_sets_its_own_interval() -> None:
    assert _trigger_interval(_PIPELINES / "centrum/bronze/raw_device_lifecycle_events.py") is not None
