locals {
  # The store reload's policy fixes these. The bundle's reload job sets the same values
  # (apps/data/resources/serving_store_reload.job.yml), since a job update that differs fails the policy.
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

  # The workspace and the service principals belong to foundation/dev (foundation.tf). The
  # application IDs are sensitive there, to keep them out of the foundation's logs; the grants here
  # name them, so they are unwrapped.
  databricks_workspace_id                      = data.terraform_remote_state.foundation.outputs.databricks_workspace_id
  node_service_principal_application_id        = nonsensitive(data.terraform_remote_state.foundation.outputs.node_service_principal_application_id)
  github_cicd_service_principal_application_id = nonsensitive(data.terraform_remote_state.foundation.outputs.github_cicd_service_principal_application_id)

  # Whether the pipelines carry the store feed, which the bundle decides (apps/data/resources).
  # It only arms the feed's alerts, so turning the feed on or off changes both in one PR.
  serving_store_feed = true

  # Dev's always-on pipelines run on weekdays between these hours. The stream keeps a week, so what
  # arrives over a weekend waits for Monday's start. The bundle's dev schedules carry the same hours
  # (apps/data/resources/pipeline_hours.job.yml), so change both in one pull request.
  pipeline_hours = {
    start_hour = 7
    stop_hour  = 19
    timezone   = "Europe/Amsterdam"
  }

  # While they are stopped, and for three hours after a start, the alerts and the status page do not
  # read lateness, a stall or a backlog as a fault. Three hours, because the macro pipeline can still
  # be catching up an hour and a half after the start, and a latency reading stays the newest one
  # for up to 75 minutes when nothing follows it.
  pipeline_quiet_hours = {
    from_hour  = local.pipeline_hours.stop_hour
    until_hour = local.pipeline_hours.start_hour + 3
    timezone   = local.pipeline_hours.timezone
  }

  # The heartbeat export runs every day until half past the hour after the stop, so it has written
  # its last file by this evening hour, and by this morning one the first refresh has been read.
  heartbeat_quiet_hours = {
    from_hour  = local.pipeline_hours.stop_hour + 2
    until_hour = local.pipeline_hours.start_hour + 2
    timezone   = local.pipeline_hours.timezone
  }

  # Needs the centrum pipeline that drops health checks from raw_data to be running here.
  ingest_healthcheck_publishing = true

  # Needs a HealthcheckAgeMinutes datapoint here: the stalled rule fires on no data.
  ingest_healthcheck_alerting = true

  # Whether this environment posts to the status Slack channel. The webhook is set with
  # `pnpm secrets:set dev status-slack`.
  status_slack_enabled = false

  # Under databricks-cli the CLI's own login signs in, as the person running the plan.
  databricks_client_id = var.databricks_auth_type == "databricks-cli" ? null : var.databricks_client_id
}
