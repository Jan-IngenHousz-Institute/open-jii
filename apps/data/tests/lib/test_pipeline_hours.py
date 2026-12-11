"""Dev's always-on pipelines run on weekdays inside the working hours and are stopped outside them."""

from __future__ import annotations

import importlib.util
import sys
import types
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest
from openjii.pipeline_hours import PipelineHours, WorkingHours

_TASK_PATH = Path(__file__).parents[2] / "src/tasks/pipeline_hours_task.py"
_HOURS = WorkingHours(start_hour=7, stop_hour=19, timezone="Europe/Amsterdam")


@dataclass
class _Pipelines:
    states: dict[str, str]
    calls: list[tuple[str, str]] = field(default_factory=list)
    broken: frozenset[str] = frozenset()

    def get(self, pipeline_id: str) -> types.SimpleNamespace:
        if pipeline_id in self.broken:
            raise PermissionError(f"no access to {pipeline_id}")
        state = types.SimpleNamespace(value=self.states[pipeline_id])
        return types.SimpleNamespace(name=f"Pipeline {pipeline_id}", state=state)

    def start_update(self, pipeline_id: str) -> None:
        self.calls.append(("start", pipeline_id))

    def stop(self, pipeline_id: str) -> None:
        self.calls.append(("stop", pipeline_id))


def _utc(text: str) -> datetime:
    return datetime.fromisoformat(text).replace(tzinfo=timezone.utc)


@pytest.mark.parametrize(
    ("moment", "covered"),
    [
        # Wednesday 9 December 2026: Amsterdam is an hour ahead of UTC.
        ("2026-12-09T05:59:00", False),
        ("2026-12-09T06:00:00", True),
        ("2026-12-09T17:59:00", True),
        ("2026-12-09T18:00:00", False),
        # Saturday and Sunday at midday.
        ("2026-12-12T11:00:00", False),
        ("2026-12-13T11:00:00", False),
        # Wednesday 8 July 2026: two hours ahead, so the same local hours start an hour earlier in UTC.
        ("2026-07-08T04:59:00", False),
        ("2026-07-08T05:00:00", True),
        ("2026-07-08T16:59:00", True),
        ("2026-07-08T17:00:00", False),
        # Sunday 23:30 UTC is already Monday in Amsterdam, and still night there.
        ("2026-12-13T23:30:00", False),
    ],
)
def test_working_hours_are_weekdays_on_the_local_clock(moment: str, covered: bool) -> None:
    assert _HOURS.cover(_utc(moment)) is covered


@pytest.mark.parametrize(
    ("state", "moment", "said", "calls"),
    [
        ("IDLE", "2026-12-09T06:00:00", "Pipeline p1 started", [("start", "p1")]),
        ("FAILED", "2026-12-09T06:00:00", "Pipeline p1 started", [("start", "p1")]),
        ("RUNNING", "2026-12-09T06:00:00", "Pipeline p1 left running", []),
        ("STARTING", "2026-12-09T06:00:00", "Pipeline p1 left running", []),
        ("RUNNING", "2026-12-09T18:00:00", "Pipeline p1 stopped", [("stop", "p1")]),
        ("STARTING", "2026-12-10T00:00:00", "Pipeline p1 stopped", [("stop", "p1")]),
        ("IDLE", "2026-12-09T18:00:00", "Pipeline p1 left stopped", []),
        ("FAILED", "2026-12-12T06:00:00", "Pipeline p1 left stopped", []),
    ],
)
def test_a_pipeline_is_started_inside_the_hours_and_stopped_outside(
    state: str, moment: str, said: str, calls: list[tuple[str, str]]
) -> None:
    pipelines = _Pipelines({"p1": state})

    assert PipelineHours(pipelines, _HOURS).keep("p1", _utc(moment)) == said
    assert pipelines.calls == calls


@pytest.mark.parametrize(
    ("state", "moment", "said", "calls"),
    [
        # Half an hour behind: still stopped when the hours start, still running when they end.
        ("IDLE", "2026-12-09T06:00:00", "Pipeline p1 left stopped", []),
        ("IDLE", "2026-12-09T06:30:00", "Pipeline p1 started", [("start", "p1")]),
        ("RUNNING", "2026-12-09T18:00:00", "Pipeline p1 left running", []),
        ("RUNNING", "2026-12-09T18:30:00", "Pipeline p1 stopped", [("stop", "p1")]),
        # At rest when the hours end, it has nothing to finish, so it is not started for half an hour.
        ("IDLE", "2026-12-09T18:00:00", "Pipeline p1 left stopped", []),
        ("FAILED", "2026-12-09T18:15:00", "Pipeline p1 left stopped", []),
        # Friday's last half hour runs; the first half hour of Saturday does not.
        ("RUNNING", "2026-12-11T18:15:00", "Pipeline p1 left running", []),
        ("RUNNING", "2026-12-11T23:15:00", "Pipeline p1 stopped", [("stop", "p1")]),
    ],
)
def test_a_pipeline_that_follows_another_keeps_the_hours_behind_it(
    state: str, moment: str, said: str, calls: list[tuple[str, str]]
) -> None:
    pipelines = _Pipelines({"p1": state})
    hours = PipelineHours(pipelines, _HOURS)

    assert hours.keep("p1", _utc(moment), behind=timedelta(minutes=30)) == said
    assert pipelines.calls == calls


class _Widgets:
    def __init__(self, values: dict[str, str]) -> None:
        self.values = values

    def text(self, name: str, default: str) -> None:
        self.values.setdefault(name, default)

    def get(self, name: str) -> str:
        return self.values[name]


def _run_task(monkeypatch: pytest.MonkeyPatch, pipelines: _Pipelines, widgets: dict[str, str]) -> None:
    sdk = types.ModuleType("databricks.sdk")
    sdk.WorkspaceClient = lambda: types.SimpleNamespace(pipelines=pipelines)  # type: ignore[attr-defined]
    monkeypatch.setitem(sys.modules, "databricks", types.ModuleType("databricks"))
    monkeypatch.setitem(sys.modules, "databricks.sdk", sdk)

    spec = importlib.util.spec_from_file_location("pipeline_hours_task", _TASK_PATH)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    module.dbutils = types.SimpleNamespace(widgets=_Widgets(widgets))  # type: ignore[attr-defined]
    spec.loader.exec_module(module)


# No moment falls inside these hours, so the task stops whatever runs, whenever the test runs.
_NEVER = {"START_HOUR": "0", "STOP_HOUR": "0", "TIMEZONE": "Europe/Amsterdam"}


def test_the_task_keeps_every_pipeline_it_is_given(monkeypatch: pytest.MonkeyPatch) -> None:
    pipelines = _Pipelines({"p1": "RUNNING", "p2": "IDLE", "p3": "RUNNING"})

    _run_task(monkeypatch, pipelines, {"PIPELINES": '{"p1": 0, "p2": 0, "p3": 30}', **_NEVER})

    assert pipelines.calls == [("stop", "p1"), ("stop", "p3")]


def test_the_task_reaches_the_other_pipelines_before_it_fails_on_one(monkeypatch: pytest.MonkeyPatch) -> None:
    pipelines = _Pipelines({"p1": "RUNNING", "p2": "RUNNING"}, broken=frozenset({"p1"}))

    with pytest.raises(RuntimeError, match="p1: PermissionError: no access to p1"):
        _run_task(monkeypatch, pipelines, {"PIPELINES": '{"p1": 0, "p2": 30}', **_NEVER})

    assert pipelines.calls == [("stop", "p2")]


def test_the_task_refuses_to_run_without_its_pipelines(monkeypatch: pytest.MonkeyPatch) -> None:
    with pytest.raises(ValueError, match="widget PIPELINES is required and empty"):
        _run_task(monkeypatch, _Pipelines({}), {"PIPELINES": " ", **_NEVER})
