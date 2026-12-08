"""Devices that published inside the activity window and have gone quiet for longer than their
own cadence explains.

Cadence is the median gap between a device's consecutive arrivals, so a daily logger and a
ten-second logger are each judged against their own rhythm. A device with one measurement has
no cadence and is judged against the floor alone.

Arrival time, not the payload's own clock: a device with a drifted clock would otherwise read
as silent for ever while it publishes normally.
"""

from __future__ import annotations

from openjii.metrics.constants import (
    ACTIVITY_WINDOW_DAYS,
    DEVICE_SILENCE_CADENCE_MULTIPLIER,
    DEVICE_SILENCE_FLOOR_MINUTES,
    MEASUREMENT_TIMESTAMP_FLOOR,
)


def silent_devices_sql(silver_table: str, last_activity_table: str) -> str:
    """One row per silent device, longest quiet first, with what the broker last saw of it."""
    floor_seconds = DEVICE_SILENCE_FLOOR_MINUTES * 60
    return f"""
        WITH arrivals AS (
          SELECT client_id,
                 processed_timestamp,
                 lag(processed_timestamp) OVER (PARTITION BY client_id ORDER BY processed_timestamp)
                   AS previous_at
          FROM {silver_table}
          WHERE timestamp >= TIMESTAMP'{MEASUREMENT_TIMESTAMP_FLOOR}'
            AND timestamp <= current_timestamp()
            AND processed_timestamp >= current_timestamp() - INTERVAL {ACTIVITY_WINDOW_DAYS} DAYS
            AND client_id IS NOT NULL
        ),
        cadence AS (
          SELECT client_id,
                 percentile_approx(unix_timestamp(processed_timestamp) - unix_timestamp(previous_at), 0.5)
                   AS median_interval_seconds,
                 max(processed_timestamp) AS last_data_at
          FROM arrivals
          GROUP BY client_id
        ),
        quiet AS (
          SELECT *, unix_timestamp(current_timestamp()) - unix_timestamp(last_data_at) AS quiet_seconds
          FROM cadence
        )
        SELECT quiet.client_id,
               quiet.last_data_at,
               quiet.median_interval_seconds,
               CAST(quiet.quiet_seconds / 60 AS BIGINT) AS silent_for_minutes,
               -- A device with no lifecycle event is unknown, not disconnected.
               coalesce(connectivity.last_event_type = 'connected', false) AS silent_while_connected,
               connectivity.last_event_at
        FROM quiet
        LEFT JOIN {last_activity_table} AS connectivity ON connectivity.client_id = quiet.client_id
        WHERE quiet.quiet_seconds > greatest(
          {floor_seconds},
          coalesce(quiet.median_interval_seconds * {DEVICE_SILENCE_CADENCE_MULTIPLIER}, {floor_seconds})
        )
        ORDER BY silent_for_minutes DESC
    """


def silent_roster_sql(silver_table: str, last_activity_table: str, limit: int) -> str:
    """The `limit` longest-quiet silent devices, each row carrying how many there are in all.

    One statement, so the count and the roster share one reading of the clock and of the tables.
    """
    return f"""
        SELECT *, count(*) OVER () AS silent_devices
        FROM ({silent_devices_sql(silver_table, last_activity_table)})
        ORDER BY silent_for_minutes DESC
        LIMIT {limit}
    """
