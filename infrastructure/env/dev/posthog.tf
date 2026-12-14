# PostHog as code. openJII has one PostHog project (80726) for every environment, because the
# organisation is on PostHog's free plan, which allows a single project; events carry an
# `environment` property to tell environments apart. The project belongs to neither environment, so
# it is applied from this root, which applies on every merge to main: a flag change goes live when
# its pull request merges, not with the next prod promotion. Prod's root does not touch PostHog.
#
# On a paid plan each root would own a project of its own (`posthog_project`), and this moves out.
locals {
  production_lab = jsondecode(file("${path.module}/../prod/lab.auto.tfvars.json"))
}

module "posthog" {
  lab_analytics = local.production_lab.lab_analytics && local.production_lab.analytics_recording_gate && local.production_lab.lab_stage == "live"
  source        = "../../modules/posthog"

  # Issue events carry no environment, so every error alert, prod's included, posts here.
  slack_webhook_url = local.slack_webhooks.posthog
}
