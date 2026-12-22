# Dev: tofu init -backend-config=dev.s3.tfbackend && tofu plan -var-file=dev.tfvars
environment = "dev"

# Domains: dev.openjii.org, a zone of its own that prod's zone delegates to.
use_environment_prefix = true
dev_zone_name_servers  = []
lab_zone_name_servers  = []
web_sets_cookie_domain = false
web_rate_limit         = 500

# Features dev runs first or alone
manage_posthog = true
# The stream keeps a week (kinesis_retention_hours), so what arrives over a weekend waits for
# Monday's start.
pipeline_hours = {
  start_hour = 7
  stop_hour  = 19
  timezone   = "Europe/Amsterdam"
}
auto_loader_file_events    = true
iot_payload_sample_percent = 10
status_slack_enabled       = false
ecr_grants_deploy_role     = true

# Network and ingest. A zone's outage may cut dev's outbound traffic.
nat_gateway_count       = 1
access_logs_bucket_name = "open-jii-eu-central-1-access-logs"
kinesis_shard_count     = 1
kinesis_retention_hours = 168

# Sandboxes
sandbox_force_delete                     = true
sandbox_log_retention_days               = 7
macro_sandbox_flow_log_retention_days    = 14
macro_sandbox_reserved_concurrency       = 10
calibration_sandbox_reserved_concurrency = 5

# Databricks compute and jobs
pipeline_environment_setting = "dev"
centrum_compute = {
  # Graviton with the same cores, memory and local disk as r6id.large and r7i.xlarge. Databricks
  # does not mix Graviton and x86 in one cluster, so the driver moves too.
  node_type_id            = "r7gd.large"
  driver_node_type_id     = "r7g.xlarge"
  num_workers             = 1
  first_on_demand         = 1
  pipeline_aws_attributes = false
  shuffle_partitions      = "2"
}
macro_compute = {
  node_type_id       = "r5a.large"
  first_on_demand    = 1
  shuffle_partitions = "2"
}
metrics_pipeline_development_mode   = true
data_export_retries                 = 1
project_transfer_performance_target = "PERFORMANCE_OPTIMIZED"
backend_warehouse = {
  cluster_size     = "2X-Small"
  max_num_clusters = 1
  auto_stop_mins   = 1
}
serving_store_feed_start_versions = {
  measurements  = "58430"
  uploads       = "44"
  macro_results = "57120"
  # The sheets' copy needs no history: the first load owes every sheet to it once
  # (docs/runbooks/procedures/serving-store-reload.md).
  metadata_rows = "latest"
  device_events = "2193"
}

# Data stores
aurora_backup_retention_days     = 3
aurora_skip_final_snapshot       = true
serving_store_volume_size_gb     = 100
serving_store_log_retention_days = 7
# Two cores send two write partitions at a time, which leaves the store's second core to its merges
# and reads during a reload.
serving_store_reload_worker_type = "r6id.large"

# Monitoring. Measured over 14 days on this stream while dev's consumer ran on a schedule: the median
# iterator age was 2.8M ms and 600000 would have fired in 315 of 316 hours. Continuous since 23 Sep,
# it still peaked at 156 minutes in the five days after, so two hours stays.
ingest_lag_threshold_ms              = 7200000
experiment_latency_threshold_seconds = 120
