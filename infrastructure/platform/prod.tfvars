# Prod: tofu init -backend-config=prod.s3.tfbackend && tofu plan -var-file=prod.tfvars
environment = "prod"

# Domains: prod owns openjii.org, and delegates dev.openjii.org and lab.openjii.org from its zone.
use_environment_prefix = false
dev_zone_name_servers = [
  "ns-904.awsdns-49.net",
  "ns-495.awsdns-61.com",
  "ns-1815.awsdns-34.co.uk",
  "ns-1477.awsdns-56.org",
]
# lab.openjii.org is served from openJII Lab's own AWS account (243111812735). The NS record was
# created by hand on 2026-11-13 and adopted on 2026-11-20.
lab_zone_name_servers = [
  "ns-1325.awsdns-37.org",
  "ns-402.awsdns-50.com",
  "ns-1802.awsdns-33.co.uk",
  "ns-628.awsdns-14.net",
]
web_sets_cookie_domain = true
web_rate_limit         = 2500

# Features dev runs first or alone
manage_posthog             = false
pipeline_hours             = null
auto_loader_file_events    = false
iot_payload_sample_percent = 0
status_slack_enabled       = false
ecr_grants_deploy_role     = false

# Network and ingest. A NAT gateway in each zone.
nat_gateway_count       = null
access_logs_bucket_name = "open-jii-prod-access-logs"
kinesis_shard_count     = 3
kinesis_retention_hours = 72

# Sandboxes
sandbox_force_delete                     = false
sandbox_log_retention_days               = 30
macro_sandbox_flow_log_retention_days    = 30
macro_sandbox_reserved_concurrency       = 20
calibration_sandbox_reserved_concurrency = 10

# Databricks compute and jobs
pipeline_environment_setting = "PROD"
centrum_compute = {
  node_type_id        = "r6id.large"
  driver_node_type_id = "r7i.xlarge"
  # Fixed, because a resize took longer than the bursts it answered, and every worker it replaced
  # was a new VM for AWS Config and Security Hub to record.
  num_workers             = 4
  first_on_demand         = 2
  pipeline_aws_attributes = true
  shuffle_partitions      = "8"
}
macro_compute = {
  node_type_id       = "m5a.xlarge"
  first_on_demand    = 2
  shuffle_partitions = "4"
}
metrics_pipeline_development_mode   = false
data_export_retries                 = 2
project_transfer_performance_target = "STANDARD"
backend_warehouse = {
  cluster_size     = "2X-Small"
  max_num_clusters = 2
  auto_stop_mins   = 5
}
serving_store_feed_start_versions = {
  measurements  = "668268"
  uploads       = "168"
  macro_results = "636558"
  metadata_rows = "latest"
  device_events = "103310"
}

# Data stores
aurora_backup_retention_days     = 6
aurora_skip_final_snapshot       = false
serving_store_volume_size_gb     = 400
serving_store_log_retention_days = 30
# Prod's tables need more local disk for a reload's shuffle than r6id.large's 118 GB. Its 16 cores
# send all four of the writer's partitions to the store at once; a reload while users read it is
# not measured.
serving_store_reload_worker_type = "r6id.4xlarge"

# Monitoring
ingest_lag_threshold_ms              = 600000
experiment_latency_threshold_seconds = 60
