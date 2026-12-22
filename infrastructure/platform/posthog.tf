# PostHog as code. openJII has one PostHog project (80726) for every environment, because the
# organisation is on PostHog's free plan, which allows a single project; events carry an
# `environment` property to tell environments apart. The project belongs to neither environment, so
# it is applied from dev, which applies on every merge to main: a flag change goes live when its pull
# request merges, not with the next prod promotion. Prod does not touch PostHog (var.manage_posthog).
#
# On a paid plan each root would own a project of its own (`posthog_project`), and this moves out.
module "posthog" {
  source = "../modules/posthog"
  count  = var.manage_posthog ? 1 : 0

  # Issue events carry no environment, so every error alert, prod's included, posts here.
  slack_webhook_url = local.slack_webhooks.posthog
}
