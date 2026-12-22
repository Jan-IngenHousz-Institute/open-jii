# What differs between dev and prod. Each environment's values are in <env>.tfvars, and none of these
# has a default, so a variables file that leaves one out fails the plan instead of falling back.

# Domains

variable "use_environment_prefix" {
  description = "Serve the environment under <environment>.<domain>, as dev does, instead of the root domain"
  type        = bool
}

variable "dev_zone_name_servers" {
  description = "Name servers of dev's hosted zone, delegated from the root domain's zone; empty where the environment does not own the root domain"
  type        = list(string)
}

variable "lab_zone_name_servers" {
  description = "Name servers of openJII Lab's hosted zone, delegated from the root domain's zone; empty where the environment does not own the root domain"
  type        = list(string)
}

variable "web_sets_cookie_domain" {
  description = "Give the web server COOKIE_DOMAIN, so its cookies cover the environment's subdomains"
  type        = bool
}

variable "web_rate_limit" {
  description = "Requests per five minutes from one address before the web firewall counts it"
  type        = number
}

# Features one environment runs first or alone

variable "manage_posthog" {
  description = "Apply the shared PostHog project from this environment (posthog.tf); exactly one environment does"
  type        = bool
}

variable "pipeline_hours" {
  description = "Weekday hours the always-on pipelines run, which also quiets the alerts and the status page outside them; null runs them around the clock"
  type = object({
    start_hour = number
    stop_hour  = number
    timezone   = string
  })
}

variable "auto_loader_file_events" {
  description = "Have Centrum's Auto Loader streams read the large payload and device lifecycle locations through file events instead of listing them"
  type        = bool
}

variable "iot_payload_sample_percent" {
  description = "Share of ingest messages, in percent, copied to the payload samples log group"
  type        = number
}

variable "status_slack_enabled" {
  description = "Post to the status Slack channel. The webhook is set with `pnpm secrets:set <env> status-slack`"
  type        = bool
}

variable "ecr_grants_deploy_role" {
  description = "Name the deploy role in the backend and migration runner repositories' policies"
  type        = bool
}

# Network and ingest

variable "nat_gateway_count" {
  description = "NAT gateways; null keeps one in each zone"
  type        = number
}

variable "access_logs_bucket_name" {
  description = "The access logs bucket, whose name predates a naming scheme"
  type        = string
}

variable "kinesis_shard_count" {
  description = "Shards of the ingest stream"
  type        = number
}

variable "kinesis_retention_hours" {
  description = "Hours the ingest stream keeps a record"
  type        = number
}

# Sandboxes

variable "sandbox_force_delete" {
  description = "Let OpenTofu delete the sandboxes' image repositories while they hold images"
  type        = bool
}

variable "sandbox_log_retention_days" {
  description = "Days the sandboxes' function logs are kept"
  type        = number
}

variable "macro_sandbox_flow_log_retention_days" {
  description = "Days the macro sandbox's VPC flow logs are kept"
  type        = number
}

variable "macro_sandbox_reserved_concurrency" {
  description = "Reserved concurrency of the macro sandbox functions"
  type        = number
}

variable "calibration_sandbox_reserved_concurrency" {
  description = "Reserved concurrency of the calibration sandbox functions"
  type        = number
}

# Databricks compute and jobs

variable "pipeline_environment_setting" {
  description = "The ENVIRONMENT setting the Centrum and macro pipelines read"
  type        = string
}

variable "centrum_compute" {
  description = "Centrum's cluster, at a fixed size. first_on_demand also goes into its cluster policy; pipeline_aws_attributes repeats the spot settings on the pipeline itself"
  type = object({
    node_type_id            = string
    driver_node_type_id     = string
    num_workers             = number
    first_on_demand         = number
    pipeline_aws_attributes = bool
    shuffle_partitions      = string
  })
}

variable "macro_compute" {
  description = "The macro pipeline's worker and its spot settings"
  type = object({
    node_type_id       = string
    first_on_demand    = number
    shuffle_partitions = string
  })
}

variable "metrics_pipeline_development_mode" {
  description = "Run the metrics pipeline in development mode, which keeps its cluster between runs and skips retries"
  type        = bool
}

variable "data_export_retries" {
  description = "Retries of a failed data export task"
  type        = number
}

variable "project_transfer_performance_target" {
  description = "Serverless performance target of the project transfer job: STANDARD or PERFORMANCE_OPTIMIZED"
  type        = string
}

variable "backend_warehouse" {
  description = "The SQL warehouse the backend reads through"
  type = object({
    cluster_size     = string
    max_num_clusters = number
    auto_stop_mins   = number
  })
}

variable "serving_store_feed_start_versions" {
  description = <<-EOT
    The gold version each feed sink starts at when its checkpoint is new. Gold keeps old versions'
    files for seven days, so read these on the day the feed first ships, and again before any
    checkpoint reset (docs/runbooks/store-feed-stalled.md). With every one empty the feed and its
    alerts are off. Only device_events may be empty while others hold a version, which keeps its
    sink off. Any other empty one fails its own pipeline at start: Centrum for measurements, uploads
    and metadata_rows, the macro pipeline for macro_results. device_events is silver's lifecycle
    events, whose change feed starts at the version that switched it on.
  EOT
  type        = map(string)
}

# Data stores

variable "aurora_backup_retention_days" {
  description = "Days Aurora keeps its automated backups"
  type        = number
}

variable "aurora_skip_final_snapshot" {
  description = "Delete the Aurora cluster without a final snapshot"
  type        = bool
}

variable "serving_store_volume_size_gb" {
  description = "Size of the serving store's data volume"
  type        = number
}

variable "serving_store_log_retention_days" {
  description = "Days the serving store's logs are kept"
  type        = number
}

variable "serving_store_reload_worker_type" {
  description = "Node type of the serving store reload's worker, whose local disk holds the load's shuffle"
  type        = string
}

# Monitoring

variable "ingest_lag_threshold_ms" {
  description = "Iterator age of the ingest stream that counts as a stall"
  type        = number
}

variable "experiment_latency_threshold_seconds" {
  description = "p95 seconds from silver to the experiment tables, per half hour, that counts as falling behind"
  type        = number
}
