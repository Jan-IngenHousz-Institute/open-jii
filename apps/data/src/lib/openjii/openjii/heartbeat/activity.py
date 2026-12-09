"""Rolling activity counters over silver: how much was measured in the last day, week and
month, and by how many devices, experiments and people.

Counted by measurement time and never past the present, since a device with a skewed clock
reports future timestamps.
"""

from __future__ import annotations

from openjii.metrics.constants import ACTIVITY_WINDOW_DAYS, WEEKLY_WINDOW_DAYS


def activity_sql(silver_table: str) -> str:
    """One row of counters. The widest window bounds the read, so older rows are never counted."""
    in_week = f"timestamp >= current_timestamp() - INTERVAL {WEEKLY_WINDOW_DAYS} DAYS"
    return f"""
        SELECT
          count_if(timestamp >= current_timestamp() - INTERVAL 24 HOURS) AS measurements_24h,
          count_if({in_week}) AS measurements_7d,
          count(DISTINCT CASE WHEN {in_week} THEN experiment_id END) AS experiments_7d,
          count(DISTINCT CASE WHEN {in_week} THEN user_id END) AS contributors_7d,
          count(DISTINCT CASE WHEN {in_week} THEN device_id END) AS devices_7d,
          count(DISTINCT device_id) AS devices_30d
        FROM {silver_table}
        WHERE timestamp >= current_timestamp() - INTERVAL {ACTIVITY_WINDOW_DAYS} DAYS
          AND timestamp <= current_timestamp()
    """
