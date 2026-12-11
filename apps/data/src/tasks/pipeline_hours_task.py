# Databricks notebook source
# DBTITLE 1,Pipeline Hours
# Starts the always-on pipelines inside the environment's working hours and stops them outside. The
# job runs it around the start hour, around the stop hour and at night, when it stops a pipeline that
# a deploy or a person started after hours.

# COMMAND ----------

# DBTITLE 1,Imports and configuration
import json
import traceback
from datetime import datetime, timedelta, timezone

from databricks.sdk import WorkspaceClient
from openjii.pipeline_hours import PipelineHours, WorkingHours

WIDGETS = ("PIPELINES", "START_HOUR", "STOP_HOUR", "TIMEZONE")
for name in WIDGETS:
    dbutils.widgets.text(name, "")


def required_widget(name: str) -> str:
    value = dbutils.widgets.get(name).strip()
    if not value:
        raise ValueError(f"widget {name} is required and empty")
    return value


# Each pipeline's id with the minutes it keeps behind the hours: none for one that reads the stream,
# some for one that reads what another pipeline writes.
PIPELINES: dict[str, int] = json.loads(required_widget("PIPELINES"))
hours = WorkingHours(
    start_hour=int(required_widget("START_HOUR")),
    stop_hour=int(required_widget("STOP_HOUR")),
    timezone=required_widget("TIMEZONE"),
)

# COMMAND ----------

# DBTITLE 1,Keep the hours
pipeline_hours = PipelineHours(WorkspaceClient().pipelines, hours)
now = datetime.now(timezone.utc)
failures = []

for pipeline_id, minutes_behind in PIPELINES.items():
    # One pipeline's failure is reported after the others have had their turn.
    try:
        kept = pipeline_hours.keep(pipeline_id, now, behind=timedelta(minutes=minutes_behind))
        print(f"[pipeline hours] {kept}", flush=True)
    except Exception as error:
        traceback.print_exc()
        failures.append(f"{pipeline_id}: {type(error).__name__}: {error}")

if failures:
    raise RuntimeError(f"Pipelines not kept to their hours: {'; '.join(failures)}")
