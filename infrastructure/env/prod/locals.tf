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
  }

  # The workspace and the service principals belong to foundation/prod (foundation.tf). The
  # application IDs are sensitive there, to keep them out of the foundation's logs; the grants here
  # name them, so they are unwrapped.
  databricks_workspace_id                      = data.terraform_remote_state.foundation.outputs.databricks_workspace_id
  node_service_principal_application_id        = nonsensitive(data.terraform_remote_state.foundation.outputs.node_service_principal_application_id)
  github_cicd_service_principal_application_id = nonsensitive(data.terraform_remote_state.foundation.outputs.github_cicd_service_principal_application_id)

  # The models Ask openJII calls, by the component their spend counts as. An operator can choose
  # another chat model in the assistant-answers flag; until it is listed here, its spend counts as
  # other.
  assistant_models = {
    assistant        = "system.ai.gpt-6-1-terra"
    assistant_search = "system.ai.qwen3-embedding-0-6b"
  }

  databricks_cost_components = merge({
    centrum        = { dlt_pipeline_id = module.centrum_pipeline.pipeline_id }
    macro          = { dlt_pipeline_id = module.macro_execution_pipeline.pipeline_id }
    metrics        = { dlt_pipeline_id = module.metrics_pipeline.pipeline_id }
    warehouse      = { warehouse_id = var.backend_databricks_warehouse_id }
    investigations = { warehouse_id = module.investigations_warehouse.warehouse_id }
  }, { for component, model in local.assistant_models : component => { "ai_gateway.endpoint_name" = model } })

  # The gold version each feed sink starts at when its checkpoint is new. Gold keeps old versions'
  # files for seven days, so read these on the day the feed first ships, and again before any
  # checkpoint reset (docs/runbooks/store-feed-stalled.md). With every one empty the feed and its
  # alerts are off. Only device_events may be empty while others hold a version, which keeps its sink
  # off. Any other empty one fails its own pipeline at start: Centrum for measurements, uploads and
  # metadata_rows, the macro pipeline for macro_results. device_events is silver's lifecycle events,
  # whose change feed starts at the version that switched it on.
  serving_store_feed_start_versions = {
    measurements  = "668268"
    uploads       = "168"
    macro_results = "636558"
    # The sheets' copy needs no history: the first load owes every sheet to it once
    # (docs/runbooks/procedures/serving-store-reload.md).
    metadata_rows = "latest"
    device_events = "103310"
  }
  serving_store_feed_settings = {
    for table, version in local.serving_store_feed_start_versions :
    "SERVING_STORE_FEED_START_${upper(table)}" => version if version != ""
  }
  serving_store_feed = length(local.serving_store_feed_settings) > 0

  # Only while the feed is on do the pipelines carry it: a settings change starts a pipeline
  # before a release has deployed the notebook.
  centrum_feed_notebooks = local.serving_store_feed ? ["/Workspace/Shared/.bundle/open-jii/prod/notebooks/src/pipelines/centrum/serving_store_feed"] : []
  macro_feed_notebooks   = local.serving_store_feed ? ["/Workspace/Shared/.bundle/open-jii/prod/notebooks/src/pipelines/macros/serving_store_feed"] : []

  # Needs the centrum pipeline that drops health checks from raw_data to be running here.
  ingest_healthcheck_publishing = true

  # The pipeline carries the notebook only while publishing is on: a settings change starts it before
  # a release has deployed a new notebook.
  ingest_healthcheck_notebooks = local.ingest_healthcheck_publishing ? ["/Workspace/Shared/.bundle/open-jii/prod/notebooks/src/pipelines/centrum/bronze/ingest_healthchecks"] : []

  # Needs a HealthcheckAgeMinutes datapoint here: the stalled rule fires on no data.
  ingest_healthcheck_alerting = true

  # Whether this environment posts to the status Slack channel. The webhook is set with
  # `pnpm secrets:set prod status-slack`.
  status_slack_enabled = false

  # Under databricks-cli the CLI's own login signs in, as the person running the plan.
  databricks_client_id = var.databricks_auth_type == "databricks-cli" ? null : var.databricks_client_id
}
