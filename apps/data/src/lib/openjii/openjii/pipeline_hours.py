"""Keeps an environment's always-on pipelines to its working hours.

A continuous pipeline holds its cluster for as long as it runs, whether or not anything arrives.
Stopped, it leaves what arrives in the stream, and the next start reads on from its checkpoints,
so the stream has to keep records for longer than the longest stop.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Any, Protocol
from zoneinfo import ZoneInfo

_SATURDAY = 5

# In any other state the pipeline has an update that is starting, running or on its way down.
_AT_REST = frozenset({"IDLE", "FAILED"})


class Pipelines(Protocol):
    """The part of the workspace client's pipelines API this needs."""

    def get(self, pipeline_id: str) -> Any: ...

    def start_update(self, pipeline_id: str) -> Any: ...

    def stop(self, pipeline_id: str) -> Any: ...


@dataclass(frozen=True)
class WorkingHours:
    """Weekdays from `start_hour` up to `stop_hour`, on the clock of `timezone`."""

    start_hour: int
    stop_hour: int
    timezone: str

    def cover(self, moment: datetime) -> bool:
        local = moment.astimezone(ZoneInfo(self.timezone))
        is_weekday = local.weekday() < _SATURDAY
        return is_weekday and self.start_hour <= local.hour < self.stop_hour


class PipelineHours:
    def __init__(self, pipelines: Pipelines, hours: WorkingHours) -> None:
        self._pipelines = pipelines
        self._hours = hours

    def keep(self, pipeline_id: str, now: datetime, behind: timedelta = timedelta(0)) -> str:
        """Starts the pipeline inside the hours, stops it outside them, and says which.

        A pipeline that reads what another writes keeps the hours `behind` it: it starts once that
        one is up, and stops once it has worked through what that one left. After the hours it is
        only finishing, so one at rest then is left at rest.
        """
        pipeline = self._pipelines.get(pipeline_id)
        is_at_rest = pipeline.state.value in _AT_REST
        is_inside_its_hours = self._hours.cover(now - behind)
        may_start = is_inside_its_hours and self._hours.cover(now)

        if may_start and is_at_rest:
            self._pipelines.start_update(pipeline_id)
            return f"{pipeline.name} started"

        if not is_inside_its_hours and not is_at_rest:
            self._pipelines.stop(pipeline_id)
            return f"{pipeline.name} stopped"

        return f"{pipeline.name} left {'stopped' if is_at_rest else 'running'}"
