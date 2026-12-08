"""Pure string constants used by the centrum DLT pipeline.

No Spark session dependency. Safe to import anywhere.
"""

from __future__ import annotations

# Bronze / silver table-name *defaults*. The actual table names used by the
# pipeline are read from spark.conf in ``runtime.py`` so they can be overridden
# per-environment without recompiling the wheel.
BRONZE_TABLE_DEFAULT = "raw_data"
SILVER_TABLE_DEFAULT = "clean_data"

# How long a streamed measurement waits at a step for that step's next update. A step takes it only
# once its own updates are shown to finish inside it.
MEASUREMENT_PATH_TRIGGER_INTERVAL = "2 seconds"

# How often a table of distinct keys looks for new ones. An update commits to its table and lists its
# checkpoint whether or not it adds a row, and what reads these tables refreshes once a minute.
# experiment_uploaded_data_schemas keeps Databricks' default, because the upload job waits on it.
DISTINCT_KEYS_TRIGGER_INTERVAL = "30 seconds"

# Captures the experiment id from an ingest topic. tooling/devkit/src/commands/ingest-replay.ts
# copies it, with the health check's segment below.
INGEST_TOPIC_EXPERIMENT_PATTERN = r"experiment/data_ingest/v1/([^/]+)/"

# The experiment segment of the ingest health check's topic. Bronze keeps messages with it out of
# raw_data, so it must equal the segment in infrastructure/modules/monitoring/ingest-healthcheck/main.tf.
INGEST_HEALTHCHECK_EXPERIMENT_ID = "healthcheck"
INGEST_HEALTHCHECKS_TABLE = "ingest_healthchecks"

# How often a Kinesis reader asks the stream whether its shards changed, which they do only when the
# stream is resized. Databricks' default asks every second.
KINESIS_SHARD_FETCH_INTERVAL = "60s"

# Gold layer
EXPERIMENT_RAW_DATA_TABLE = "experiment_raw_data"
EXPERIMENT_MACRO_DATA_TABLE = "experiment_macro_data"

EXPERIMENT_CONTRIBUTORS_TABLE = "experiment_contributors"
EXPERIMENT_DEVICES_TABLE = "experiment_devices"
EXPERIMENT_TABLE_METADATA = "experiment_table_metadata"
EXPERIMENT_UPLOADED_DATA_TABLE = "experiment_uploaded_data"

# The backend's copy of the experiments' metadata sheets, outside the pipeline.
EXPERIMENT_CUSTOM_METADATA_TABLE = "experiment_custom_metadata"

# Distinct keys, appended by a streaming dropDuplicates. Many-to-many pairs,
# hence bridge rather than dim.
BRIDGE_EXPERIMENT_CONTRIBUTOR_TABLE = "bridge_experiment_contributor"
BRIDGE_EXPERIMENT_DEVICE_TABLE = "bridge_experiment_device"
EXPERIMENT_DEVICE_KEYS_TABLE = "experiment_device_keys"

# One sample per distinct schema of a VARIANT column, so the metadata table
# infers schemas without reading every row.
EXPERIMENT_RAW_DATA_SCHEMAS_TABLE = "experiment_raw_data_schemas"
EXPERIMENT_UPLOADED_DATA_SCHEMAS_TABLE = "experiment_uploaded_data_schemas"
EXPERIMENT_MACRO_DATA_SCHEMAS_TABLE = "experiment_macro_data_schemas"

# Streaming bronze (non-Kinesis sources)
RAW_IMPORTED_DATA_TABLE = "raw_imported_data"
RAW_UPLOADED_DATA_TABLE = "raw_uploaded_data"
RAW_LARGE_DATA_TABLE = "raw_large_data"

# DLT mirror of a backend-managed table
METADATA_SOURCE_TABLE = "experiment_metadata_source"

# Backend's macro batch endpoint requires UUID macro_ids; non-UUIDs trigger
# request-wide 400s. Gate at gold so bad rows never reach the UDF.
MACRO_ID_UUID_PATTERN = r"(?i)\A[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\z"

# Device connectivity (AWS IoT presence lifecycle events)
RAW_DEVICE_LIFECYCLE_EVENTS_TABLE = "raw_device_lifecycle_events"
CLEAN_DEVICE_LIFECYCLE_EVENTS_TABLE = "clean_device_lifecycle_events"
DEVICE_LAST_ACTIVITY_TABLE = "device_last_activity"
