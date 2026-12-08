"""How much of the last day's ingest was unusable, and why.

Read from bronze, because a payload that fails to parse never reaches silver to be counted
there. The reasons are the ones silver drops, cannot attribute or keeps damaged: unparseable
JSON, no experiment in the topic or partition key, no payload timestamp, no device id, and a
sample whose macros silver cannot read. Device status messages carry no timestamp by design,
so they are counted apart.
"""

from __future__ import annotations

from openjii.metrics.constants import INGEST_QUALITY_WINDOW_HOURS

# Ambytes publish their status with "status" where the legacy 8-segment topic carries a protocol id.
STATUS_TOPIC_PATTERN = "^(?:[^/]+/){7}status$"


def ingest_quality_sql(bronze_table: str, silver_table: str, hours: int = INGEST_QUALITY_WINDOW_HOURS) -> str:
    """One row: rows ingested in the window, the count for each reason, and the bad share."""
    since = f"current_timestamp() - INTERVAL {hours} HOURS"
    return f"""
        WITH bronze AS (
          SELECT parsed_data IS NULL AS unparseable,
                 -- Bronze coalesces two regexp_extract calls, and a non-match yields an empty
                 -- string, so an unroutable row is usually empty and seldom null.
                 (experiment_id IS NULL OR length(experiment_id) = 0) AS unroutable,
                 coalesce(parsed_data.topic RLIKE '{STATUS_TOPIC_PATTERN}', false) AS status_message,
                 parsed_data.timestamp IS NULL AS no_timestamp,
                 parsed_data.device_id IS NULL AS no_device_id
          FROM {bronze_table}
          WHERE ingestion_timestamp >= {since}
        ),
        reasons AS (
          -- An unparseable row's fields are null for a different reason, so it counts once.
          SELECT unparseable,
                 unroutable,
                 status_message,
                 (no_timestamp AND NOT unparseable AND NOT status_message) AS missing_timestamp,
                 (no_device_id AND NOT unparseable) AS missing_device_id
          FROM bronze
        ),
        bronze_counts AS (
          SELECT count(*) AS ingested_rows,
                 count_if(unparseable) AS unparseable_rows,
                 count_if(unroutable) AS unroutable_rows,
                 count_if(missing_timestamp) AS missing_timestamp_rows,
                 count_if(missing_device_id) AS missing_device_id_rows,
                 count_if(status_message) AS status_message_rows,
                 count_if(unparseable OR unroutable OR missing_timestamp OR missing_device_id)
                   AS bronze_bad_rows
          FROM reasons
        ),
        silver_counts AS (
          -- Silver reads macros out of an array sample, so any other shape leaves the list
          -- empty. Counted on silver because bronze still holds compressed samples.
          SELECT count_if(
                   NOT startswith(ltrim(sample), '[')
                   AND get_json_object(sample, '$.macros') IS NOT NULL
                   AND size(macros) = 0
                 ) AS unread_macro_rows
          FROM {silver_table}
          WHERE processed_timestamp >= {since}
        )
        SELECT ingested_rows,
               unparseable_rows,
               unroutable_rows,
               missing_timestamp_rows,
               missing_device_id_rows,
               status_message_rows,
               unread_macro_rows,
               bronze_bad_rows + unread_macro_rows AS bad_rows,
               IF(ingested_rows > 0, (bronze_bad_rows + unread_macro_rows) / ingested_rows, 0D) AS bad_rate
        FROM bronze_counts CROSS JOIN silver_counts
    """
