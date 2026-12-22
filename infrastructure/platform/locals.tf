locals {
  # The wheels the classic pipelines take as environment dependencies and the store reload as
  # task libraries.
  pipeline_wheels = [
    "/Workspace/Shared/.bundle/open-jii/${var.environment}/artifacts/.internal/enrich-0.1.0-py3-none-any.whl",
    "/Workspace/Shared/.bundle/open-jii/${var.environment}/artifacts/.internal/openjii-0.1.0-py3-none-any.whl",
    "/Workspace/Shared/.bundle/open-jii/${var.environment}/artifacts/.internal/data_repair-0.1.0-py3-none-any.whl",
  ]

  # The store reload's policy fixes these and its job sets them, so a job update passes the policy.
  serving_store_reload_aws_attributes = {
    availability           = "SPOT_WITH_FALLBACK"
    first_on_demand        = 2
    zone_id                = "auto"
    spot_bid_price_percent = 100
  }

  # Each consumer's webhook stays in state, because the resource that posts with it holds it. A
  # webhook per consumer keeps a leaked one to one consumer's channel (rotate-a-secret.md).
  slack_webhooks = {
    databricks = var.slack_webhook_url_databricks != "" ? var.slack_webhook_url_databricks : var.slack_webhook_url
    grafana    = var.slack_webhook_url_grafana != "" ? var.slack_webhook_url_grafana : var.slack_webhook_url
    posthog    = var.slack_webhook_url_posthog != "" ? var.slack_webhook_url_posthog : var.slack_webhook_url
  }

  # The workspace and the service principals belong to foundation/<env> (foundation.tf). The
  # application IDs are sensitive there, to keep them out of the foundation's logs; the grants here
  # name them, so they are unwrapped.
  databricks_workspace_id                      = data.terraform_remote_state.foundation.outputs.databricks_workspace_id
  node_service_principal_application_id        = nonsensitive(data.terraform_remote_state.foundation.outputs.node_service_principal_application_id)
  github_cicd_service_principal_application_id = nonsensitive(data.terraform_remote_state.foundation.outputs.github_cicd_service_principal_application_id)

  databricks_cost_components = {
    centrum        = { dlt_pipeline_id = module.centrum_pipeline.pipeline_id }
    macro          = { dlt_pipeline_id = module.macro_execution_pipeline.pipeline_id }
    metrics        = { dlt_pipeline_id = module.metrics_pipeline.pipeline_id }
    warehouse      = { warehouse_id = var.backend_databricks_warehouse_id }
    investigations = { warehouse_id = module.investigations_warehouse.warehouse_id }
  }

  serving_store_feed_settings = {
    for table, version in var.serving_store_feed_start_versions :
    "SERVING_STORE_FEED_START_${upper(table)}" => version if version != ""
  }
  serving_store_feed = length(local.serving_store_feed_settings) > 0

  # While the always-on pipelines are stopped (var.pipeline_hours), and for three hours after a
  # start, the alerts and the status page do not read lateness, a stall or a backlog as a fault.
  # Three hours, because the macro pipeline can still be catching up an hour and a half after the
  # start, and a latency reading stays the newest one for up to 75 minutes when nothing follows it.
  pipeline_quiet_hours = var.pipeline_hours == null ? null : {
    from_hour  = var.pipeline_hours.stop_hour
    until_hour = var.pipeline_hours.start_hour + 3
    timezone   = var.pipeline_hours.timezone
  }

  # The heartbeat export runs every day until half past the hour after the stop, so it has written
  # its last file by this evening hour, and by this morning one the first refresh has been read.
  heartbeat_quiet_hours = var.pipeline_hours == null ? null : {
    from_hour  = var.pipeline_hours.stop_hour + 2
    until_hour = var.pipeline_hours.start_hour + 2
    timezone   = var.pipeline_hours.timezone
  }

  # Hourly, which is how often the backend reads the figures. Under pipeline hours, at half past
  # while the pipelines run: the heartbeat export reads the tables' age at about five and 35 past,
  # so a healthy refresh is read at about 30 or 60 minutes and a missed last one passes 90 before
  # the night.
  # Format: "seconds minutes hours day-of-month month day-of-week"
  metrics_refresh_schedule = var.pipeline_hours == null ? "0 0 * * * ?" : "0 30 ${var.pipeline_hours.start_hour}-${var.pipeline_hours.stop_hour} * * ?"

  # Every half hour. Under pipeline hours, from the start until an hour after the stop, so the last
  # runs count the half hour the macro pipeline stops in, and weekends too, because each run reports
  # the previous day's Databricks spend. Overnight there is nothing to count, and the alerts and the
  # status page expect the silence.
  heartbeat_export_schedule = var.pipeline_hours == null ? "0 0/30 * * * ?" : "0 0/30 ${var.pipeline_hours.start_hour}-${var.pipeline_hours.stop_hour + 1} * * ?"

  pipeline_schedule_timezone = var.pipeline_hours == null ? "UTC" : var.pipeline_hours.timezone

  # A notebook of the bundle this environment deploys.
  bundle_notebooks = "/Workspace/Shared/.bundle/open-jii/${var.environment}/notebooks/src"

  # The names Databricks shows carry the environment in capitals, such as Centrum-DLT-Pipeline-DEV.
  name_suffix = upper(var.environment)

  # The domain the environment serves: dev.openjii.org for dev, openjii.org itself for prod.
  site_domain = var.use_environment_prefix ? "${var.environment}.${var.domain_name}" : var.domain_name

  # Only while the feed is on do the pipelines carry it: a settings change starts a pipeline
  # before a release has deployed the notebook.
  centrum_feed_notebooks = local.serving_store_feed ? ["${local.bundle_notebooks}/pipelines/centrum/serving_store_feed"] : []
  macro_feed_notebooks   = local.serving_store_feed ? ["${local.bundle_notebooks}/pipelines/macros/serving_store_feed"] : []

  # Needs the centrum pipeline that drops health checks from raw_data to be running here.
  ingest_healthcheck_publishing = true

  # The pipeline carries the notebook only while publishing is on: a settings change starts it before
  # a release has deployed a new notebook.
  ingest_healthcheck_notebooks = local.ingest_healthcheck_publishing ? ["${local.bundle_notebooks}/pipelines/centrum/bronze/ingest_healthchecks"] : []

  # Needs a HealthcheckAgeMinutes datapoint here: the stalled rule fires on no data.
  ingest_healthcheck_alerting = true

  # Under databricks-cli the CLI's own login signs in, as the person running the plan.
  databricks_client_id = var.databricks_auth_type == "databricks-cli" ? null : var.databricks_client_id
}
