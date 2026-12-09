locals {
  # Each consumer's webhook stays in state, because the resource that posts with it holds it. A
  # webhook per consumer keeps a leaked one to one consumer's channel (rotate-a-secret.md).
  slack_webhooks = {
    databricks = var.slack_webhook_url_databricks != "" ? var.slack_webhook_url_databricks : var.slack_webhook_url
    grafana    = var.slack_webhook_url_grafana != "" ? var.slack_webhook_url_grafana : var.slack_webhook_url
    posthog    = var.slack_webhook_url_posthog != "" ? var.slack_webhook_url_posthog : var.slack_webhook_url
  }

  # Whether the pipelines carry the store feed, which the bundle decides (apps/data/resources).
  # It only arms the feed's alerts, so turning the feed on or off changes both in one PR.
  serving_store_feed = true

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
