terraform {
  required_providers {
    grafana = {
      source                = "grafana/grafana"
      version               = ">= 4.2.1"
      configuration_aliases = [grafana.amg]
    }
    aws = {
      source  = "hashicorp/aws"
      version = ">= 5.0"
    }
  }
}

data "aws_caller_identity" "current" {}

locals {
  # Explore on one log group, filtered to the lines that share one id: a backend request's, or an
  # IoT message's trace. __ID__ is where each link puts the id its row carries.
  log_explore_urls = {
    for key, group in {
      backend = { name = var.ecs_log_group_name, field = "req.id" }
      iot     = { name = var.iot_log_group_name, field = "traceId" }
      } : key => replace(replace(
        "/explore?schemaVersion=1&orgId=1&panes=${urlencode(jsonencode({
          logs = {
            datasource = grafana_data_source.cloudwatch_logs_source.uid
            range      = { from = "__FROM__", to = "__TO__" }
            queries = [{
              refId       = "A"
              datasource  = { type = "cloudwatch", uid = grafana_data_source.cloudwatch_logs_source.uid }
              queryMode   = "Logs"
              region      = var.aws_region
              statsGroups = []
              expression  = "fields @timestamp, @message | filter ${group.field} = \"__ID__\" | sort @timestamp asc"
              logGroups = [{
                accountId = data.aws_caller_identity.current.account_id
                arn       = "arn:aws:logs:${var.aws_region}:${data.aws_caller_identity.current.account_id}:log-group:${group.name}:*"
                name      = group.name
              }]
            }]
          }
        }))}",
    "__FROM__", "$${__from}"), "__TO__", "$${__to}")
  }

  dashboard_vars = {
    backend_request_logs_url           = replace(local.log_explore_urls.backend, "__ID__", "$${__data.fields.request}")
    iot_trace_logs_url                 = replace(local.log_explore_urls.iot, "__ID__", "$${__data.fields.trace}")
    datasource_uid                     = grafana_data_source.cloudwatch_source.uid
    logs_datasource_uid                = grafana_data_source.cloudwatch_logs_source.uid
    project                            = var.project
    environment                        = var.environment
    aws_region                         = var.aws_region
    cloudfront_distribution_id         = var.cloudfront_distribution_id
    load_balancer_dimension            = join("/", slice(split("/", var.load_balancer_arn), 1, length(split("/", var.load_balancer_arn))))
    target_group_dimension             = element(split(":", var.target_group_arn), length(split(":", var.target_group_arn)) - 1)
    ecs_cluster_name                   = var.ecs_cluster_name
    ecs_service_name                   = var.ecs_service_name
    server_function_name               = var.server_function_name
    db_cluster_identifier              = var.db_cluster_identifier
    kinesis_stream_name                = var.kinesis_stream_name
    kinesis_shard_count                = var.kinesis_shard_count
    ecs_log_group_name                 = var.ecs_log_group_name
    iot_log_group_name                 = var.iot_log_group_name
    account_id                         = data.aws_caller_identity.current.account_id
    macro_sandbox_python_function_name = lookup(var.macro_sandbox_function_names, "python", "")
    macro_sandbox_js_function_name     = lookup(var.macro_sandbox_function_names, "js", "")
    macro_sandbox_r_function_name      = lookup(var.macro_sandbox_function_names, "r", "")
    calibration_sandbox_function_name  = var.calibration_sandbox_function_name
    route53_health_check_id            = var.route53_health_check_id
  }
}

# Create a CloudWatch data source in AMG
resource "grafana_data_source" "cloudwatch_source" {
  provider   = grafana.amg
  type       = "cloudwatch"
  name       = "cw-datasource"
  is_default = true

  json_data_encoded = jsonencode({
    defaultRegion = var.aws_region
    authType      = "default" # AMG uses SigV4 with the workspace role
  })
}

# Create a separate CloudWatch Logs data source for log queries
resource "grafana_data_source" "cloudwatch_logs_source" {
  provider   = grafana.amg
  type       = "cloudwatch"
  name       = "cw-logs-datasource"
  is_default = false

  json_data_encoded = jsonencode({
    defaultRegion = var.aws_region
    authType      = "default"
    logGroupNames = [var.ecs_log_group_name]
  })
}

# PostHog through the Infinity plugin, for the errors it groups into issues. The key is
# read-only and only ever sent to PostHog.
resource "grafana_data_source" "posthog" {
  count = var.posthog_grafana_api_key == "" ? 0 : 1

  provider = grafana.amg
  type     = "yesoreyeram-infinity-datasource"
  name     = "posthog"

  json_data_encoded = jsonencode({
    auth_method  = "bearerToken"
    allowedHosts = ["https://eu.posthog.com"]
  })

  secure_json_data_encoded = jsonencode({
    bearerToken = var.posthog_grafana_api_key
  })
}

resource "grafana_folder" "folder" {
  provider = grafana.amg
  title    = "${var.environment} Dashboards"
  uid      = "${var.environment}-dashboards"
}

# The folder's permissions were never in code and drifted: prod granted the Admin role only, so
# viewers, the daily round's account among them, saw none of its dashboards or alert rules. This
# replaces the whole list on every apply.
resource "grafana_folder_permission" "folder" {
  provider   = grafana.amg
  folder_uid = grafana_folder.folder.uid

  permissions {
    role       = "Admin"
    permission = "Admin"
  }

  permissions {
    role       = "Editor"
    permission = "Edit"
  }

  permissions {
    role       = "Viewer"
    permission = "View"
  }
}

### Alerting rules 

resource "grafana_contact_point" "slack" {
  provider = grafana.amg
  name     = "slack"

  slack {
    url = var.slack_webhook_url
  }

  lifecycle {
    ignore_changes = [slack]
  }
}


# ============================================================================
# ALERT RULES - Standard monitoring
# ============================================================================

# Backend API Alerts
resource "grafana_rule_group" "backend_alerts" {
  provider           = grafana.amg
  name               = "Backend API Alerts"
  folder_uid         = grafana_folder.folder.uid
  interval_seconds   = 60
  disable_provenance = true

  rule {
    name      = "Backend High CPU Usage"
    condition = "C"

    data {
      ref_id         = "A"
      query_type     = ""
      datasource_uid = grafana_data_source.cloudwatch_source.uid

      model = jsonencode({
        refId      = "A"
        region     = var.aws_region
        namespace  = "AWS/ECS"
        metricName = "CPUUtilization"
        statistic  = "Average"
        dimensions = {
          ClusterName = var.ecs_cluster_name
          ServiceName = var.ecs_service_name
        }
      })

      relative_time_range {
        from = 300
        to   = 0
      }
    }

    data {
      ref_id         = "B"
      query_type     = ""
      datasource_uid = "__expr__"

      model = <<EOT
{"conditions":[{"evaluator":{"params":[0,0],"type":"gt"},"operator":{"type":"and"},"query":{"params":["A"]},"reducer":{"params":[],"type":"last"},"type":"query"}],"datasource":{"name":"Expression","type":"__expr__","uid":"__expr__"},"expression":"A","hide":false,"intervalMs":1000,"maxDataPoints":43200,"reducer":"last","refId":"B","type":"reduce"}
EOT

      relative_time_range {
        from = 0
        to   = 0
      }
    }

    data {
      ref_id         = "C"
      query_type     = ""
      datasource_uid = "__expr__"

      model = jsonencode({
        expression = "$B > 80"
        type       = "math"
        refId      = "C"
      })

      relative_time_range {
        from = 0
        to   = 0
      }
    }

    no_data_state  = "NoData"
    exec_err_state = "OK"
    for            = "5m"

    annotations = {
      description      = "Backend ECS service CPU usage is above 80%"
      summary          = "High CPU usage on backend service"
      runbook_url      = "${var.runbook_base_url}/docs/runbooks/api-cpu.md"
      __dashboardUid__ = local.heartbeat_daily_uid
      __panelId__      = local.heartbeat_panel_ids["api-cpu"]
    }
    labels = {
      metric_id = "api-cpu"
      severity  = "warning"
      service   = "backend"
    }
  }

  rule {
    name      = "Backend Service Unhealthy"
    condition = "C"

    data {
      ref_id         = "A"
      query_type     = ""
      datasource_uid = grafana_data_source.cloudwatch_source.uid

      model = jsonencode({
        refId      = "A"
        region     = var.aws_region
        namespace  = "AWS/ApplicationELB"
        metricName = "UnHealthyHostCount"
        statistic  = "Maximum"
        dimensions = {
          TargetGroup  = local.dashboard_vars.target_group_dimension
          LoadBalancer = local.dashboard_vars.load_balancer_dimension
        }
      })

      relative_time_range {
        from = 300
        to   = 0
      }
    }

    data {
      ref_id         = "B"
      query_type     = ""
      datasource_uid = "__expr__"

      model = <<EOT
{"conditions":[{"evaluator":{"params":[0,0],"type":"gt"},"operator":{"type":"and"},"query":{"params":["A"]},"reducer":{"params":[],"type":"last"},"type":"query"}],"datasource":{"name":"Expression","type":"__expr__","uid":"__expr__"},"expression":"A","hide":false,"intervalMs":1000,"maxDataPoints":43200,"reducer":"last","refId":"B","type":"reduce"}
EOT

      relative_time_range {
        from = 0
        to   = 0
      }
    }

    data {
      ref_id         = "C"
      query_type     = ""
      datasource_uid = "__expr__"

      model = jsonencode({
        expression = "$B > 0"
        type       = "math"
        refId      = "C"
      })

      relative_time_range {
        from = 0
        to   = 0
      }
    }

    no_data_state  = "OK"
    exec_err_state = "OK"
    for            = "2m"

    annotations = {
      description      = "Unhealthy targets detected in backend service"
      summary          = "Backend service has unhealthy targets"
      runbook_url      = "${var.runbook_base_url}/docs/runbooks/api-hosts-unhealthy.md"
      __dashboardUid__ = local.heartbeat_daily_uid
      __panelId__      = local.heartbeat_panel_ids["api-hosts-unhealthy"]
    }
    labels = {
      metric_id = "api-hosts-unhealthy"
      severity  = "critical"
      service   = "backend"
    }
  }

  rule {
    name      = "Backend High 5xx Error Rate"
    condition = "C"

    data {
      ref_id         = "A"
      query_type     = ""
      datasource_uid = grafana_data_source.cloudwatch_source.uid

      model = jsonencode({
        refId            = "A"
        region           = var.aws_region
        namespace        = "AWS/ApplicationELB"
        metricName       = "HTTPCode_Target_5XX_Count"
        statistic        = "Sum"
        period           = "300"
        matchExact       = true
        metricEditorMode = 0
        metricQueryType  = 0
        queryMode        = "Metrics"
        dimensions = {
          LoadBalancer = [local.dashboard_vars.load_balancer_dimension]
        }
      })

      relative_time_range {
        from = 300
        to   = 0
      }
    }

    data {
      ref_id         = "B"
      query_type     = ""
      datasource_uid = "__expr__"

      model = <<EOT
{"conditions":[{"evaluator":{"params":[0,0],"type":"gt"},"operator":{"type":"and"},"query":{"params":["A"]},"reducer":{"params":[],"type":"sum"},"type":"query"}],"datasource":{"name":"Expression","type":"__expr__","uid":"__expr__"},"expression":"A","hide":false,"intervalMs":1000,"maxDataPoints":43200,"reducer":"sum","refId":"B","type":"reduce"}
EOT

      relative_time_range {
        from = 0
        to   = 0
      }
    }

    data {
      ref_id         = "C"
      query_type     = ""
      datasource_uid = "__expr__"

      model = jsonencode({
        expression = "$B > 5"
        type       = "math"
        refId      = "C"
      })

      relative_time_range {
        from = 0
        to   = 0
      }
    }

    no_data_state  = "OK"
    exec_err_state = "OK"
    for            = "5m"

    annotations = {
      description      = "Backend is returning 5xx errors"
      summary          = "5xx errors detected on backend service"
      runbook_url      = "${var.runbook_base_url}/docs/runbooks/backend-5xx.md"
      __dashboardUid__ = local.heartbeat_daily_uid
      __panelId__      = local.heartbeat_panel_ids["backend-5xx"]
    }
    labels = {
      metric_id = "backend-5xx"
      severity  = "warning"
      service   = "backend"
    }
  }

  # Catalog entry 99. Published per Dependency, so matchExact false with only the environment
  # covers every service and each series alerts on its own. The backend publishes every five
  # minutes, so no series at all means the checks themselves stopped.
  rule {
    name      = "Backend Dependency Unreachable"
    condition = "C"

    data {
      ref_id         = "A"
      query_type     = ""
      datasource_uid = grafana_data_source.cloudwatch_source.uid

      model = jsonencode({
        refId      = "A"
        region     = var.aws_region
        namespace  = "OpenJII/Backend"
        metricName = "DependencyUp"
        statistic  = "Minimum"
        period     = "300"
        dimensions = {
          Environment = var.environment
        }
        matchExact = false
      })

      relative_time_range {
        from = 900
        to   = 0
      }
    }

    data {
      ref_id         = "B"
      query_type     = ""
      datasource_uid = "__expr__"

      model = jsonencode({
        expression = "A"
        type       = "reduce"
        reducer    = "last"
        refId      = "B"
        settings = {
          mode = "dropNN"
        }
      })

      relative_time_range {
        from = 0
        to   = 0
      }
    }

    data {
      ref_id         = "C"
      query_type     = ""
      datasource_uid = "__expr__"

      model = jsonencode({
        expression = "$B < 1"
        type       = "math"
        refId      = "C"
      })

      relative_time_range {
        from = 0
        to   = 0
      }
    }

    no_data_state  = "Alerting"
    exec_err_state = "OK"
    for            = "15m"

    annotations = {
      description      = "The backend has not reached a service it depends on for 15 minutes, or has stopped checking. Requests that need that service fail."
      summary          = "Backend cannot reach a service it depends on"
      runbook_url      = "${var.runbook_base_url}/docs/runbooks/dependency-health.md"
      __dashboardUid__ = local.heartbeat_daily_uid
      __panelId__      = local.heartbeat_panel_ids["dependency-health"]
    }
    labels = {
      metric_id = "dependency-health"
      severity  = "warning"
      service   = "backend"
    }
  }

  # Catalog entry 19. A rejected call that carried a key id is most likely the pipeline failing to
  # reach the backend: it records the rejection on each row and carries on, so nothing else shows
  # it. The metric filter leaves out calls with no key id, since anyone can send one.
  rule {
    name      = "Pipeline Calls Rejected"
    condition = "C"

    data {
      ref_id         = "A"
      query_type     = ""
      datasource_uid = grafana_data_source.cloudwatch_source.uid

      model = jsonencode({
        refId      = "A"
        region     = var.aws_region
        namespace  = "OpenJII/Backend"
        metricName = "PipelineCallsRejected"
        statistic  = "Sum"
        period     = "300"
        dimensions = {}
        matchExact = true
      })

      relative_time_range {
        from = 900
        to   = 0
      }
    }

    data {
      ref_id         = "B"
      query_type     = ""
      datasource_uid = "__expr__"

      model = jsonencode({
        expression = "A"
        type       = "reduce"
        reducer    = "max"
        refId      = "B"
        settings = {
          mode             = "replaceNN"
          replaceWithValue = 0
        }
      })

      relative_time_range {
        from = 0
        to   = 0
      }
    }

    data {
      ref_id         = "C"
      query_type     = ""
      datasource_uid = "__expr__"

      model = jsonencode({
        expression = "$B > 0"
        type       = "math"
        refId      = "C"
      })

      relative_time_range {
        from = 0
        to   = 0
      }
    }

    no_data_state  = "OK"
    exec_err_state = "OK"
    for            = "5m"

    annotations = {
      description      = "The backend refused calls from the pipeline that carried a key id. Macro results from those calls are missing, and any project transfer among them is marked failed."
      summary          = "Backend is rejecting the pipeline's calls"
      runbook_url      = "${var.runbook_base_url}/docs/runbooks/webhook-failures.md"
      __dashboardUid__ = local.heartbeat_daily_uid
      __panelId__      = local.heartbeat_panel_ids["webhook-failures"]
    }
    labels = {
      metric_id = "webhook-failures"
      severity  = "warning"
      service   = "backend"
    }
  }

  # Catalog entry 138. Any use of the Google Play review account outside a review means someone
  # else has its address or code, and a refused new sign-in method means someone is trying to keep
  # access.
  rule {
    name      = "Play Review Account Used"
    condition = "C"

    data {
      ref_id         = "A"
      query_type     = ""
      datasource_uid = grafana_data_source.cloudwatch_source.uid

      model = jsonencode({
        refId      = "A"
        region     = var.aws_region
        namespace  = "OpenJII/Backend"
        metricName = "PlayReviewAccountUse"
        statistic  = "Sum"
        period     = "300"
        dimensions = {}
        matchExact = true
      })

      relative_time_range {
        from = 900
        to   = 0
      }
    }

    data {
      ref_id         = "B"
      query_type     = ""
      datasource_uid = "__expr__"

      model = jsonencode({
        expression = "A"
        type       = "reduce"
        reducer    = "max"
        refId      = "B"
        settings = {
          mode             = "replaceNN"
          replaceWithValue = 0
        }
      })

      relative_time_range {
        from = 0
        to   = 0
      }
    }

    data {
      ref_id         = "C"
      query_type     = ""
      datasource_uid = "__expr__"

      model = jsonencode({
        expression = "$B > 0"
        type       = "math"
        refId      = "C"
      })

      relative_time_range {
        from = 0
        to   = 0
      }
    }

    no_data_state  = "OK"
    exec_err_state = "OK"
    for            = "5m"

    annotations = {
      description      = "Someone signed in to, tried, or tried to add a sign-in method to the Google Play review account. Outside a review that is not Google's reviewers."
      summary          = "The Play review account was used"
      runbook_url      = "${var.runbook_base_url}/docs/runbooks/play-review-account-use.md"
      __dashboardUid__ = local.heartbeat_daily_uid
      __panelId__      = local.heartbeat_panel_ids["play-review-account-use"]
    }
    labels = {
      metric_id = "play-review-account-use"
      severity  = "warning"
      service   = "backend"
    }
  }
}

# Notification email. The backend publishes the outbox's gauges every five minutes from each
# task, 0 when nothing waits, so no data there means the reporting has stopped and its rule fires.
# SES publishes the account's reputation only once it has sent enough mail to judge, so no data
# on those two is quiet, not broken.
resource "grafana_rule_group" "email_health" {
  provider         = grafana.amg
  name             = "Notification Email Health"
  folder_uid       = grafana_folder.folder.uid
  interval_seconds = 60

  # Catalog entry 141. Every task publishes the same age, so the highest reads right however many
  # run. A relay outage holds every row; one email failing on every attempt crosses it too. No
  # point at all for the query's 15 minutes and the 5 to hold means the job reporting the outbox
  # has stopped, while email may be stuck, so no data fires as well.
  rule {
    name      = "Notification Emails Waiting"
    condition = "C"

    data {
      ref_id         = "A"
      query_type     = ""
      datasource_uid = grafana_data_source.cloudwatch_source.uid

      model = jsonencode({
        refId      = "A"
        region     = var.aws_region
        namespace  = "OpenJII/Backend"
        metricName = "NotificationEmailOldestWaitingSeconds"
        statistic  = "Maximum"
        period     = "300"
        dimensions = {
          Environment = var.environment
        }
        matchExact = true
      })

      relative_time_range {
        from = 900
        to   = 0
      }
    }

    data {
      ref_id         = "B"
      query_type     = ""
      datasource_uid = "__expr__"

      model = jsonencode({
        expression = "A"
        type       = "reduce"
        reducer    = "last"
        refId      = "B"
        settings = {
          mode = "dropNN"
        }
      })

      relative_time_range {
        from = 0
        to   = 0
      }
    }

    data {
      ref_id         = "C"
      query_type     = ""
      datasource_uid = "__expr__"

      model = jsonencode({
        expression = "$B > 900"
        type       = "math"
        refId      = "C"
      })

      relative_time_range {
        from = 0
        to   = 0
      }
    }

    no_data_state  = "Alerting"
    exec_err_state = "OK"
    for            = "5m"

    annotations = {
      description      = "An email has waited in the outbox for over 15 minutes. Either the mail relay is unreachable and the whole outbox is waiting, or one email is failing on every attempt. It also fires when the backend has stopped reporting the outbox."
      summary          = "Notification emails are not leaving"
      runbook_url      = "${var.runbook_base_url}/docs/runbooks/email-outbox-waiting.md"
      __dashboardUid__ = local.heartbeat_daily_uid
      __panelId__      = local.heartbeat_panel_ids["email-outbox-waiting"]
    }
    labels = {
      metric_id = "email-outbox-waiting"
      severity  = "warning"
      service   = "backend"
    }
  }

  # Catalog entry 142. SES's account-level figure, without dimensions: each environment is its
  # own account. SES publishes it only around sends, with gaps of over a day on a quiet account, so
  # the query looks back three days and the rule reads the newest point.
  rule {
    name      = "Email Bounce Rate"
    condition = "C"

    data {
      ref_id         = "A"
      query_type     = ""
      datasource_uid = grafana_data_source.cloudwatch_source.uid

      model = jsonencode({
        refId      = "A"
        region     = var.aws_region
        namespace  = "AWS/SES"
        metricName = "Reputation.BounceRate"
        statistic  = "Average"
        period     = "300"
        dimensions = {}
        matchExact = true
      })

      relative_time_range {
        from = 259200
        to   = 0
      }
    }

    data {
      ref_id         = "B"
      query_type     = ""
      datasource_uid = "__expr__"

      model = jsonencode({
        expression = "A"
        type       = "reduce"
        reducer    = "last"
        refId      = "B"
        settings = {
          mode = "dropNN"
        }
      })

      relative_time_range {
        from = 0
        to   = 0
      }
    }

    data {
      ref_id         = "C"
      query_type     = ""
      datasource_uid = "__expr__"

      model = jsonencode({
        expression = "$B > 0.04"
        type       = "math"
        refId      = "C"
      })

      relative_time_range {
        from = 0
        to   = 0
      }
    }

    no_data_state  = "OK"
    exec_err_state = "OK"
    for            = "15m"

    annotations = {
      description      = "The account's bounce rate is nearing 5%, where AWS places it under review; at 10% it may pause sending, sign-in codes included."
      summary          = "Email bounce rate is nearing AWS's review line"
      runbook_url      = "${var.runbook_base_url}/docs/runbooks/email-bounce-rate.md"
      __dashboardUid__ = local.heartbeat_daily_uid
      __panelId__      = local.heartbeat_panel_ids["email-bounce-rate"]
    }
    labels = {
      metric_id = "email-bounce-rate"
      severity  = "warning"
      service   = "email"
    }
  }

  # Catalog entry 143. The same as the bounce rate, against AWS's 0.1% review line.
  rule {
    name      = "Email Complaint Rate"
    condition = "C"

    data {
      ref_id         = "A"
      query_type     = ""
      datasource_uid = grafana_data_source.cloudwatch_source.uid

      model = jsonencode({
        refId      = "A"
        region     = var.aws_region
        namespace  = "AWS/SES"
        metricName = "Reputation.ComplaintRate"
        statistic  = "Average"
        period     = "300"
        dimensions = {}
        matchExact = true
      })

      relative_time_range {
        from = 259200
        to   = 0
      }
    }

    data {
      ref_id         = "B"
      query_type     = ""
      datasource_uid = "__expr__"

      model = jsonencode({
        expression = "A"
        type       = "reduce"
        reducer    = "last"
        refId      = "B"
        settings = {
          mode = "dropNN"
        }
      })

      relative_time_range {
        from = 0
        to   = 0
      }
    }

    data {
      ref_id         = "C"
      query_type     = ""
      datasource_uid = "__expr__"

      model = jsonencode({
        expression = "$B > 0.0008"
        type       = "math"
        refId      = "C"
      })

      relative_time_range {
        from = 0
        to   = 0
      }
    }

    no_data_state  = "OK"
    exec_err_state = "OK"
    for            = "15m"

    annotations = {
      description      = "The account's complaint rate is nearing 0.1%, where AWS places it under review; at 0.5% it may pause sending, sign-in codes included."
      summary          = "Email complaint rate is nearing AWS's review line"
      runbook_url      = "${var.runbook_base_url}/docs/runbooks/email-complaint-rate.md"
      __dashboardUid__ = local.heartbeat_daily_uid
      __panelId__      = local.heartbeat_panel_ids["email-complaint-rate"]
    }
    labels = {
      metric_id = "email-complaint-rate"
      severity  = "warning"
      service   = "email"
    }
  }
}

# Copies of annotations, metadata sheets, contributors and devices. The backend publishes the
# outbox's gauges every five minutes from each task, 0 when nothing waits, so no data means the
# reporting has stopped and the rule fires.
resource "grafana_rule_group" "experiment_data_copies" {
  provider         = grafana.amg
  name             = "Experiment Data Copies"
  folder_uid       = grafana_folder.folder.uid
  interval_seconds = 60

  # Catalog entry 151. Every task publishes the same age, so the highest reads right however many
  # run. A copy unreachable for everyone holds every row; one record failing on every attempt
  # crosses it too. No point at all for the query's 15 minutes and the 5 to hold means the job
  # reporting the outbox has stopped, as when it cannot count the outbox, while copies may be
  # stuck, so no data fires as well.
  rule {
    name      = "Experiment Data Copies Waiting"
    condition = "C"

    data {
      ref_id         = "A"
      query_type     = ""
      datasource_uid = grafana_data_source.cloudwatch_source.uid

      model = jsonencode({
        refId      = "A"
        region     = var.aws_region
        namespace  = "OpenJII/Backend"
        metricName = "ExperimentDataCopyOldestWaitingSeconds"
        statistic  = "Maximum"
        period     = "300"
        dimensions = {
          Environment = var.environment
        }
        matchExact = true
      })

      relative_time_range {
        from = 900
        to   = 0
      }
    }

    data {
      ref_id         = "B"
      query_type     = ""
      datasource_uid = "__expr__"

      model = jsonencode({
        expression = "A"
        type       = "reduce"
        reducer    = "last"
        refId      = "B"
        settings = {
          mode = "dropNN"
        }
      })

      relative_time_range {
        from = 0
        to   = 0
      }
    }

    data {
      ref_id         = "C"
      query_type     = ""
      datasource_uid = "__expr__"

      model = jsonencode({
        expression = "$B > 1800"
        type       = "math"
        refId      = "C"
      })

      relative_time_range {
        from = 0
        to   = 0
      }
    }

    no_data_state  = "Alerting"
    exec_err_state = "OK"
    for            = "5m"

    annotations = {
      description      = "A copy of an annotation, metadata sheet, contributor or device has waited in the outbox for over 30 minutes. Either the lakehouse refuses every copy, or one record fails on every attempt. Until it lands, exports, charts and the custom metadata on every page, store pages included, miss the latest edits, and the warehouse views keep a contributor's or device's previous name. It also fires when the backend has stopped reporting the outbox."
      summary          = "Experiment data copies are not landing"
      runbook_url      = "${var.runbook_base_url}/docs/runbooks/experiment-data-outbox-waiting.md"
      __dashboardUid__ = local.heartbeat_daily_uid
      __panelId__      = local.heartbeat_panel_ids["experiment-data-outbox-waiting"]
    }
    labels = {
      metric_id = "experiment-data-outbox-waiting"
      severity  = "warning"
      service   = "backend"
    }
  }
}

# CloudFront Alerts
resource "grafana_rule_group" "cloudfront_errors" {
  provider         = grafana.amg
  name             = "CloudFront Errors"
  folder_uid       = grafana_folder.folder.uid
  interval_seconds = 60

  rule {
    name      = "High CloudFront 5xx Rate"
    condition = "E"

    data {
      ref_id         = "A"
      query_type     = ""
      datasource_uid = grafana_data_source.cloudwatch_source.uid

      model = jsonencode({
        refId      = "A"
        region     = "us-east-1"
        namespace  = "AWS/CloudFront"
        metricName = "5xxErrorRate"
        statistic  = "Average"
        period     = "300"
        dimensions = {
          DistributionId = var.cloudfront_distribution_id
          Region         = "Global"
        }
      })

      relative_time_range {
        from = 600
        to   = 0
      }
    }

    data {
      ref_id         = "B"
      query_type     = ""
      datasource_uid = "__expr__"

      model = jsonencode({
        expression = "A"
        type       = "reduce"
        reducer    = "last"
        refId      = "B"
        settings = {
          mode             = "replaceNN"
          replaceWithValue = 0
        }
      })

      relative_time_range {
        from = 0
        to   = 0
      }
    }

    data {
      ref_id         = "C"
      query_type     = ""
      datasource_uid = grafana_data_source.cloudwatch_source.uid

      model = jsonencode({
        refId      = "C"
        region     = "us-east-1"
        namespace  = "AWS/CloudFront"
        metricName = "Requests"
        statistic  = "Sum"
        period     = "300"
        dimensions = {
          DistributionId = var.cloudfront_distribution_id
          Region         = "Global"
        }
      })

      relative_time_range {
        from = 600
        to   = 0
      }
    }

    data {
      ref_id         = "D"
      query_type     = ""
      datasource_uid = "__expr__"

      model = jsonencode({
        expression = "C"
        type       = "reduce"
        reducer    = "last"
        refId      = "D"
        settings = {
          mode             = "replaceNN"
          replaceWithValue = 0
        }
      })

      relative_time_range {
        from = 0
        to   = 0
      }
    }

    # The rate alone pages on a handful of failures when traffic is low: twelve 502s for one
    # oversized image tripped it on dev. Require 50 failed requests in the five minutes as well.
    # Reachability is the Route53 health-check rule's job, not this one's.
    data {
      ref_id         = "E"
      query_type     = ""
      datasource_uid = "__expr__"

      model = jsonencode({
        expression = "$B > 5 && $B * $D / 100 >= 50"
        type       = "math"
        refId      = "E"
      })

      relative_time_range {
        from = 0
        to   = 0
      }
    }

    no_data_state  = "OK"
    exec_err_state = "OK"
    for            = "2m"

    annotations = {
      description      = "Over 5% of CloudFront requests, and at least 50 of them, returned 5xx in five minutes"
      summary          = "High 5xx rate on CloudFront"
      runbook_url      = "${var.runbook_base_url}/docs/runbooks/cloudfront-errors.md"
      __dashboardUid__ = local.heartbeat_daily_uid
      __panelId__      = local.heartbeat_panel_ids["cloudfront-errors"]
    }
    labels = {
      metric_id = "cloudfront-errors"
      severity  = "critical"
      service   = "frontend"
    }
  }
}

# Site Availability Alerts (active Route53 health check probe)
resource "grafana_rule_group" "site_availability" {
  count = var.enable_site_availability_alert ? 1 : 0

  provider           = grafana.amg
  name               = "Site Availability"
  folder_uid         = grafana_folder.folder.uid
  interval_seconds   = 60
  disable_provenance = true

  rule {
    name      = "Site Down - Health Check Failing"
    condition = "C"

    data {
      ref_id         = "A"
      query_type     = ""
      datasource_uid = grafana_data_source.cloudwatch_source.uid

      model = jsonencode({
        refId      = "A"
        region     = "us-east-1"
        namespace  = "AWS/Route53"
        metricName = "HealthCheckStatus"
        statistic  = "Minimum"
        period     = "60"
        dimensions = {
          HealthCheckId = var.route53_health_check_id
        }
      })

      relative_time_range {
        from = 300
        to   = 0
      }
    }

    data {
      ref_id         = "B"
      query_type     = ""
      datasource_uid = "__expr__"

      model = jsonencode({
        expression = "A"
        type       = "reduce"
        reducer    = "last"
        refId      = "B"
      })

      relative_time_range {
        from = 0
        to   = 0
      }
    }

    data {
      ref_id         = "C"
      query_type     = ""
      datasource_uid = "__expr__"

      model = jsonencode({
        expression = "$B < 1"
        type       = "math"
        refId      = "C"
      })

      relative_time_range {
        from = 0
        to   = 0
      }
    }

    no_data_state  = "Alerting"
    exec_err_state = "Alerting"
    for            = "1m"

    annotations = {
      description      = "Route53 health check reports the site is unreachable"
      summary          = "Site is down: active health check failing"
      runbook_url      = "${var.runbook_base_url}/docs/runbooks/site-up.md"
      __dashboardUid__ = local.heartbeat_daily_uid
      __panelId__      = local.heartbeat_panel_ids["site-up"]
    }
    labels = {
      metric_id = "site-up"
      severity  = "critical"
      service   = "frontend"
    }
  }
}

# Lambda Alerts (using CloudWatch fill for missing data)
resource "grafana_rule_group" "lambda_health" {
  provider         = grafana.amg
  name             = "Lambda Health"
  folder_uid       = grafana_folder.folder.uid
  interval_seconds = 60

  rule {
    name      = "Lambda High Error Rate"
    condition = "C"

    data {
      ref_id         = "A"
      query_type     = ""
      datasource_uid = grafana_data_source.cloudwatch_source.uid

      model = jsonencode({
        refId      = "A"
        region     = var.aws_region
        namespace  = "AWS/Lambda"
        metricName = "Errors"
        statistic  = "Sum"
        dimensions = {
          FunctionName = var.server_function_name
        }
      })

      relative_time_range {
        from = 300
        to   = 0
      }
    }

    data {
      ref_id         = "B"
      query_type     = ""
      datasource_uid = "__expr__"

      model = <<EOT
{"conditions":[{"evaluator":{"params":[0,0],"type":"gt"},"operator":{"type":"and"},"query":{"params":["A"]},"reducer":{"params":[],"type":"sum"},"type":"query"}],"datasource":{"name":"Expression","type":"__expr__","uid":"__expr__"},"expression":"A","hide":false,"intervalMs":1000,"maxDataPoints":43200,"reducer":"sum","refId":"B","type":"reduce"}
EOT

      relative_time_range {
        from = 0
        to   = 0
      }
    }

    data {
      ref_id         = "C"
      query_type     = ""
      datasource_uid = "__expr__"

      model = jsonencode({
        expression = "$B > 5"
        type       = "math"
        refId      = "C"
      })

      relative_time_range {
        from = 0
        to   = 0
      }
    }

    no_data_state  = "OK"
    exec_err_state = "OK"
    for            = "1m"

    annotations = {
      description      = "Server Lambda has more than 5 errors in the last 5 minutes, so the site may be down"
      summary          = "Site may be down: Server Lambda errors detected"
      runbook_url      = "${var.runbook_base_url}/docs/runbooks/opennext-lambda-errors.md"
      __dashboardUid__ = local.heartbeat_daily_uid
      __panelId__      = local.heartbeat_panel_ids["opennext-lambda-errors"]
    }
    labels = {
      metric_id = "opennext-lambda-errors"
      severity  = "warning"
      service   = "frontend"
    }
  }

  rule {
    name      = "Lambda Throttling"
    condition = "C"

    data {
      ref_id         = "A"
      query_type     = ""
      datasource_uid = grafana_data_source.cloudwatch_source.uid

      model = jsonencode({
        refId      = "A"
        region     = var.aws_region
        namespace  = "AWS/Lambda"
        metricName = "Throttles"
        statistic  = "Sum"
        dimensions = {
          FunctionName = var.server_function_name
        }
      })

      relative_time_range {
        from = 300
        to   = 0
      }
    }

    data {
      ref_id         = "B"
      query_type     = ""
      datasource_uid = "__expr__"

      model = <<EOT
{"conditions":[{"evaluator":{"params":[0,0],"type":"gt"},"operator":{"type":"and"},"query":{"params":["A"]},"reducer":{"params":[],"type":"sum"},"type":"query"}],"datasource":{"name":"Expression","type":"__expr__","uid":"__expr__"},"expression":"A","hide":false,"intervalMs":1000,"maxDataPoints":43200,"reducer":"sum","refId":"B","type":"reduce"}
EOT

      relative_time_range {
        from = 0
        to   = 0
      }
    }

    data {
      ref_id         = "C"
      query_type     = ""
      datasource_uid = "__expr__"

      model = jsonencode({
        expression = "$B > 0"
        type       = "math"
        refId      = "C"
      })

      relative_time_range {
        from = 0
        to   = 0
      }
    }

    no_data_state  = "OK"
    exec_err_state = "OK"
    for            = "5m"

    annotations = {
      description      = "Lambda function is being throttled"
      summary          = "Lambda throttling detected"
      runbook_url      = "${var.runbook_base_url}/docs/runbooks/web-server-throttles.md"
      __dashboardUid__ = local.heartbeat_daily_uid
      __panelId__      = local.heartbeat_panel_ids["web-server-throttles"]
    }
    labels = {
      metric_id = "web-server-throttles"
      severity  = "warning"
      service   = "lambda"
    }
  }
}

resource "grafana_rule_group" "page_regeneration" {
  count = var.revalidation_dlq_name != "" ? 1 : 0

  provider         = grafana.amg
  name             = "Page Regeneration"
  folder_uid       = grafana_folder.folder.uid
  interval_seconds = 300

  # Catalog entry 145. A page whose regeneration failed five times lands in the DLQ, which keeps it
  # for 14 days. The rule fires when the count rises and clears an hour later, so one burst alerts
  # once; the daily report's board stays red until the queue is purged.
  rule {
    name      = "Page Regeneration Failures"
    condition = "C"

    data {
      ref_id         = "A"
      query_type     = ""
      datasource_uid = grafana_data_source.cloudwatch_source.uid

      model = jsonencode({
        refId      = "A"
        region     = var.aws_region
        namespace  = "AWS/SQS"
        metricName = "ApproximateNumberOfMessagesVisible"
        statistic  = "Maximum"
        dimensions = {
          QueueName = var.revalidation_dlq_name
        }
      })

      relative_time_range {
        from = 3600
        to   = 0
      }
    }

    data {
      ref_id         = "L"
      query_type     = ""
      datasource_uid = "__expr__"

      model = jsonencode({
        expression = "A"
        type       = "reduce"
        reducer    = "last"
        refId      = "L"
        settings = {
          mode             = "replaceNN"
          replaceWithValue = 0
        }
      })

      relative_time_range {
        from = 0
        to   = 0
      }
    }

    data {
      ref_id         = "M"
      query_type     = ""
      datasource_uid = "__expr__"

      model = jsonencode({
        expression = "A"
        type       = "reduce"
        reducer    = "min"
        refId      = "M"
        settings = {
          mode             = "replaceNN"
          replaceWithValue = 0
        }
      })

      relative_time_range {
        from = 0
        to   = 0
      }
    }

    data {
      ref_id         = "B"
      query_type     = ""
      datasource_uid = "__expr__"

      model = jsonencode({
        expression = "$L - $M"
        type       = "math"
        refId      = "B"
      })

      relative_time_range {
        from = 0
        to   = 0
      }
    }

    data {
      ref_id         = "C"
      query_type     = ""
      datasource_uid = "__expr__"

      model = jsonencode({
        expression = "$B > 0"
        type       = "math"
        refId      = "C"
      })

      relative_time_range {
        from = 0
        to   = 0
      }
    }

    no_data_state  = "OK"
    exec_err_state = "OK"
    for            = "5m"

    annotations = {
      description      = "New pages failed to regenerate five times and moved to the revalidation DLQ, so visitors see their old copies."
      summary          = "Web pages are failing to regenerate"
      runbook_url      = "${var.runbook_base_url}/docs/runbooks/web-regeneration-failures.md"
      __dashboardUid__ = local.heartbeat_daily_uid
      __panelId__      = local.heartbeat_panel_ids["web-regeneration-failures"]
    }
    labels = {
      metric_id = "web-regeneration-failures"
      severity  = "warning"
      service   = "frontend"
    }
  }

  # Catalog entry 149. Next keeps serving a cached Contentful read whose refresh failed and only
  # logs it, so a filter counts the line; failures for 15 minutes mean the pages have gone stale.
  rule {
    name      = "Public Page Content Not Refreshing"
    condition = "C"

    data {
      ref_id         = "A"
      query_type     = ""
      datasource_uid = grafana_data_source.cloudwatch_source.uid

      model = jsonencode({
        refId      = "A"
        region     = var.aws_region
        namespace  = "OpenJII/Web"
        metricName = "CmsRefreshFailures"
        statistic  = "Sum"
        dimensions = {}
      })

      relative_time_range {
        from = 900
        to   = 0
      }
    }

    data {
      ref_id         = "B"
      query_type     = ""
      datasource_uid = "__expr__"

      model = jsonencode({
        expression = "A"
        type       = "reduce"
        reducer    = "sum"
        refId      = "B"
        settings = {
          mode             = "replaceNN"
          replaceWithValue = 0
        }
      })

      relative_time_range {
        from = 0
        to   = 0
      }
    }

    data {
      ref_id         = "C"
      query_type     = ""
      datasource_uid = "__expr__"

      model = jsonencode({
        expression = "$B > 0"
        type       = "math"
        refId      = "C"
      })

      relative_time_range {
        from = 0
        to   = 0
      }
    }

    no_data_state  = "OK"
    exec_err_state = "OK"
    for            = "15m"

    annotations = {
      description      = "Cached Contentful reads behind the public pages keep failing to refresh, so the pages show old content."
      summary          = "Public pages have stopped following Contentful"
      runbook_url      = "${var.runbook_base_url}/docs/runbooks/web-cms-refresh-failures.md"
      __dashboardUid__ = local.heartbeat_daily_uid
      __panelId__      = local.heartbeat_panel_ids["web-cms-refresh-failures"]
    }
    labels = {
      metric_id = "web-cms-refresh-failures"
      severity  = "warning"
      service   = "frontend"
    }
  }
}

# Database Alerts
resource "grafana_rule_group" "database_health" {
  provider         = grafana.amg
  name             = "Database Health"
  folder_uid       = grafana_folder.folder.uid
  interval_seconds = 60

  rule {
    name      = "Database High CPU"
    condition = "C"

    data {
      ref_id         = "A"
      query_type     = ""
      datasource_uid = grafana_data_source.cloudwatch_source.uid

      model = jsonencode({
        refId      = "A"
        region     = var.aws_region
        namespace  = "AWS/RDS"
        metricName = "CPUUtilization"
        statistic  = "Average"
        dimensions = {
          DBClusterIdentifier = var.db_cluster_identifier
        }
      })

      relative_time_range {
        from = 300
        to   = 0
      }
    }

    data {
      ref_id         = "B"
      query_type     = ""
      datasource_uid = "__expr__"

      model = <<EOT
{"conditions":[{"evaluator":{"params":[0,0],"type":"gt"},"operator":{"type":"and"},"query":{"params":["A"]},"reducer":{"params":[],"type":"last"},"type":"query"}],"datasource":{"name":"Expression","type":"__expr__","uid":"__expr__"},"expression":"A","hide":false,"intervalMs":1000,"maxDataPoints":43200,"reducer":"last","refId":"B","type":"reduce"}
EOT

      relative_time_range {
        from = 0
        to   = 0
      }
    }

    data {
      ref_id         = "C"
      query_type     = ""
      datasource_uid = "__expr__"

      model = jsonencode({
        expression = "$B > 80"
        type       = "math"
        refId      = "C"
      })

      relative_time_range {
        from = 0
        to   = 0
      }
    }

    no_data_state  = "NoData"
    exec_err_state = "OK"
    for            = "5m"

    annotations = {
      description      = "Database CPU usage is above 80% "
      summary          = "High CPU usage on database cluster"
      runbook_url      = "${var.runbook_base_url}/docs/runbooks/database-cpu.md"
      __dashboardUid__ = local.heartbeat_daily_uid
      __panelId__      = local.heartbeat_panel_ids["database-cpu"]
    }
    labels = {
      metric_id = "database-cpu"
      severity  = "warning"
      service   = "database"
    }
  }

  rule {
    name      = "Database High Connections"
    condition = "C"

    data {
      ref_id         = "A"
      query_type     = ""
      datasource_uid = grafana_data_source.cloudwatch_source.uid

      model = jsonencode({
        refId      = "A"
        region     = var.aws_region
        namespace  = "AWS/RDS"
        metricName = "DatabaseConnections"
        statistic  = "Average"
        dimensions = {
          DBClusterIdentifier = var.db_cluster_identifier
        }
      })

      relative_time_range {
        from = 300
        to   = 0
      }
    }

    data {
      ref_id         = "B"
      query_type     = ""
      datasource_uid = "__expr__"

      model = jsonencode({
        expression = "A"
        type       = "reduce"
        reducer    = "last"
        refId      = "B"
        settings = {
          mode             = "replaceNN"
          replaceWithValue = 0
        }
      })

      relative_time_range {
        from = 0
        to   = 0
      }
    }

    data {
      ref_id         = "C"
      query_type     = ""
      datasource_uid = "__expr__"

      model = jsonencode({
        expression = "$B > 80"
        type       = "math"
        refId      = "C"
      })

      relative_time_range {
        from = 0
        to   = 0
      }
    }

    no_data_state  = "OK"
    exec_err_state = "OK"
    for            = "5m"

    annotations = {
      description      = "Database has high number of active connections (threshold: 80)"
      summary          = "High number of database connections"
      runbook_url      = "${var.runbook_base_url}/docs/runbooks/database-connections.md"
      __dashboardUid__ = local.heartbeat_daily_uid
      __panelId__      = local.heartbeat_panel_ids["database-connections"]
    }
    labels = {
      metric_id = "database-connections"
      severity  = "warning"
      service   = "database"
    }
  }
}

# Serving store. The CloudWatch agent on its instance publishes all three signals, and only
# the first treats silence as an outage, so a stopped instance alerts once here. Where the feed
# is on, the feed's timer rule goes silent with it and alerts too.
resource "grafana_rule_group" "serving_store_health" {
  provider         = grafana.amg
  name             = "Serving Store Health"
  folder_uid       = grafana_folder.folder.uid
  interval_seconds = 60

  # Catalog entry 117. Uptime only arrives while ClickHouse answers, so its absence is the
  # outage.
  rule {
    name      = "Serving Store Not Answering"
    condition = "C"

    data {
      ref_id         = "A"
      query_type     = ""
      datasource_uid = grafana_data_source.cloudwatch_source.uid

      model = jsonencode({
        refId      = "A"
        region     = var.aws_region
        namespace  = "OpenJII/ServingStore"
        metricName = "ClickHouseAsyncMetrics_Uptime"
        statistic  = "Maximum"
        dimensions = {
          Environment = var.environment
        }
      })

      relative_time_range {
        from = 300
        to   = 0
      }
    }

    data {
      ref_id         = "B"
      query_type     = ""
      datasource_uid = "__expr__"

      model = jsonencode({
        expression = "A"
        type       = "reduce"
        reducer    = "count"
        refId      = "B"
        settings = {
          mode             = "replaceNN"
          replaceWithValue = 0
        }
      })

      relative_time_range {
        from = 0
        to   = 0
      }
    }

    data {
      ref_id         = "C"
      query_type     = ""
      datasource_uid = "__expr__"

      model = jsonencode({
        expression = "$B < 1"
        type       = "math"
        refId      = "C"
      })

      relative_time_range {
        from = 0
        to   = 0
      }
    }

    no_data_state  = "Alerting"
    exec_err_state = "Alerting"
    for            = "1m"

    annotations = {
      description      = "No uptime has arrived from the serving store for five minutes: ClickHouse is not answering, or the instance or its agent has stopped. The runbook tells the three apart."
      summary          = "Serving store not answering"
      runbook_url      = "${var.runbook_base_url}/docs/runbooks/store-answers.md"
      __dashboardUid__ = local.heartbeat_daily_uid
      __panelId__      = local.heartbeat_panel_ids["store-answers"]
    }
    labels = {
      metric_id = "store-answers"
      severity  = "warning"
      service   = "serving-store"
    }
  }

  rule {
    name      = "Serving Store High Memory"
    condition = "C"

    data {
      ref_id         = "A"
      query_type     = ""
      datasource_uid = grafana_data_source.cloudwatch_source.uid

      model = jsonencode({
        refId      = "A"
        region     = var.aws_region
        namespace  = "OpenJII/ServingStore"
        metricName = "mem_used_percent"
        statistic  = "Maximum"
        dimensions = {
          Environment = var.environment
        }
      })

      relative_time_range {
        from = 300
        to   = 0
      }
    }

    data {
      ref_id         = "B"
      query_type     = ""
      datasource_uid = "__expr__"

      model = jsonencode({
        expression = "A"
        type       = "reduce"
        reducer    = "last"
        refId      = "B"
      })

      relative_time_range {
        from = 0
        to   = 0
      }
    }

    data {
      ref_id         = "C"
      query_type     = ""
      datasource_uid = "__expr__"

      model = jsonencode({
        expression = "$B > 75"
        type       = "math"
        refId      = "C"
      })

      relative_time_range {
        from = 0
        to   = 0
      }
    }

    no_data_state  = "OK"
    exec_err_state = "OK"
    for            = "5m"

    annotations = {
      description      = "The serving store's instance is above 75% memory. ClickHouse refuses queries past 80%."
      summary          = "High memory on the serving store"
      runbook_url      = "${var.runbook_base_url}/docs/runbooks/store-memory.md"
      __dashboardUid__ = local.heartbeat_daily_uid
      __panelId__      = local.heartbeat_panel_ids["store-memory"]
    }
    labels = {
      metric_id = "store-memory"
      severity  = "warning"
      service   = "serving-store"
    }
  }

  rule {
    name      = "Serving Store Disk Filling"
    condition = "C"

    data {
      ref_id         = "A"
      query_type     = ""
      datasource_uid = grafana_data_source.cloudwatch_source.uid

      model = jsonencode({
        refId      = "A"
        region     = var.aws_region
        namespace  = "OpenJII/ServingStore"
        metricName = "disk_used_percent"
        statistic  = "Maximum"
        dimensions = {
          Environment = var.environment
          path        = "/var/lib/clickhouse"
          fstype      = "ext4"
        }
      })

      relative_time_range {
        from = 300
        to   = 0
      }
    }

    data {
      ref_id         = "B"
      query_type     = ""
      datasource_uid = "__expr__"

      model = jsonencode({
        expression = "A"
        type       = "reduce"
        reducer    = "last"
        refId      = "B"
      })

      relative_time_range {
        from = 0
        to   = 0
      }
    }

    data {
      ref_id         = "C"
      query_type     = ""
      datasource_uid = "__expr__"

      model = jsonencode({
        expression = "$B > 80"
        type       = "math"
        refId      = "C"
      })

      relative_time_range {
        from = 0
        to   = 0
      }
    }

    no_data_state  = "OK"
    exec_err_state = "OK"
    for            = "15m"

    annotations = {
      description      = "The serving store's data volume is above 80% full."
      summary          = "Serving store disk filling"
      runbook_url      = "${var.runbook_base_url}/docs/runbooks/store-disk.md"
      __dashboardUid__ = local.heartbeat_daily_uid
      __panelId__      = local.heartbeat_panel_ids["store-disk"]
    }
    labels = {
      metric_id = "store-disk"
      severity  = "warning"
      service   = "serving-store"
    }
  }

  # Catalog entry 131. The store's timer reports a p95 only while the backend reads, so silence is
  # idle, as with the feed's entry 120.
  rule {
    name      = "Serving Store Reads Slow"
    condition = "C"

    data {
      ref_id         = "A"
      query_type     = ""
      datasource_uid = grafana_data_source.cloudwatch_source.uid

      model = jsonencode({
        refId      = "A"
        region     = var.aws_region
        namespace  = "OpenJII/ServingStore"
        metricName = "StoreReadP95Seconds"
        statistic  = "Maximum"
        period     = "60"
        dimensions = {
          Environment = var.environment
        }
      })

      relative_time_range {
        from = 300
        to   = 0
      }
    }

    data {
      ref_id         = "B"
      query_type     = ""
      datasource_uid = "__expr__"

      # The newest reading covers five minutes of reads. An idle window reduces to NaN, which
      # Grafana counts as firing, so it becomes 0.
      model = jsonencode({
        expression = "A"
        type       = "reduce"
        reducer    = "last"
        refId      = "B"
        settings = {
          mode             = "replaceNN"
          replaceWithValue = 0
        }
      })

      relative_time_range {
        from = 0
        to   = 0
      }
    }

    data {
      ref_id         = "C"
      query_type     = ""
      datasource_uid = "__expr__"

      model = jsonencode({
        expression = "$B > 1"
        type       = "math"
        refId      = "C"
      })

      relative_time_range {
        from = 0
        to   = 0
      }
    }

    no_data_state  = "OK"
    exec_err_state = "OK"
    for            = "10m"

    annotations = {
      description      = "For ten minutes, the slowest twentieth of the backend's reads of the serving store took over a second."
      summary          = "Serving store reads slow"
      runbook_url      = "${var.runbook_base_url}/docs/runbooks/store-read-latency.md"
      __dashboardUid__ = local.heartbeat_daily_uid
      __panelId__      = local.heartbeat_panel_ids["store-read-latency"]
    }
    labels = {
      metric_id = "store-read-latency"
      severity  = "warning"
      service   = "serving-store"
    }
  }

  # Catalog entry 152. The views refresh hourly in a chain, so a healthy age stays under 70 minutes;
  # a failed refresh keeps its view's old figures and holds back the views after it.
  rule {
    name      = "Serving Store Metrics Stale"
    condition = "C"

    data {
      ref_id         = "A"
      query_type     = ""
      datasource_uid = grafana_data_source.cloudwatch_source.uid

      model = jsonencode({
        refId      = "A"
        region     = var.aws_region
        namespace  = "OpenJII/ServingStore"
        metricName = "MetricsRefreshAgeMinutes"
        statistic  = "Maximum"
        period     = "60"
        dimensions = {
          Environment = var.environment
        }
      })

      relative_time_range {
        from = 300
        to   = 0
      }
    }

    data {
      ref_id         = "B"
      query_type     = ""
      datasource_uid = "__expr__"

      model = jsonencode({
        expression = "A"
        type       = "reduce"
        reducer    = "last"
        refId      = "B"
      })

      relative_time_range {
        from = 0
        to   = 0
      }
    }

    data {
      ref_id         = "C"
      query_type     = ""
      datasource_uid = "__expr__"

      model = jsonencode({
        expression = "$B > 120"
        type       = "math"
        refId      = "C"
      })

      relative_time_range {
        from = 0
        to   = 0
      }
    }

    no_data_state  = "OK"
    exec_err_state = "OK"
    for            = "10m"

    annotations = {
      description      = "For ten minutes, one of the serving store's platform metrics views had gone over two hours without a refresh, so the public metrics are stale."
      summary          = "Serving store metrics stale"
      runbook_url      = "${var.runbook_base_url}/docs/runbooks/store-metrics-age.md"
      __dashboardUid__ = local.heartbeat_daily_uid
      __panelId__      = local.heartbeat_panel_ids["store-metrics-age"]
    }
    labels = {
      metric_id = "store-metrics-age"
      severity  = "warning"
      service   = "serving-store"
    }
  }

  # Catalog entry 152 as well. A view that failed or never ran since the store started can show
  # an age that has not reached the rule above while its figures are older, and the timer counts
  # every view as failing when it cannot read their state. Silence is a store before 0010.
  rule {
    name      = "Serving Store Metrics Refresh Failing"
    condition = "C"

    data {
      ref_id         = "A"
      query_type     = ""
      datasource_uid = grafana_data_source.cloudwatch_source.uid

      model = jsonencode({
        refId      = "A"
        region     = var.aws_region
        namespace  = "OpenJII/ServingStore"
        metricName = "MetricsRefreshFailures"
        statistic  = "Maximum"
        period     = "60"
        dimensions = {
          Environment = var.environment
        }
      })

      relative_time_range {
        from = 300
        to   = 0
      }
    }

    data {
      ref_id         = "B"
      query_type     = ""
      datasource_uid = "__expr__"

      model = jsonencode({
        expression = "A"
        type       = "reduce"
        reducer    = "last"
        refId      = "B"
      })

      relative_time_range {
        from = 0
        to   = 0
      }
    }

    data {
      ref_id         = "C"
      query_type     = ""
      datasource_uid = "__expr__"

      model = jsonencode({
        expression = "$B > 0"
        type       = "math"
        refId      = "C"
      })

      relative_time_range {
        from = 0
        to   = 0
      }
    }

    no_data_state  = "OK"
    exec_err_state = "OK"
    for            = "10m"

    annotations = {
      description      = "For ten minutes, one of the serving store's platform metrics views was missing, had failed its last refresh or had none since the store started, or the store's timer could not read their state, so the public metrics may be stale."
      summary          = "Serving store metrics refresh failing"
      runbook_url      = "${var.runbook_base_url}/docs/runbooks/store-metrics-age.md"
      __dashboardUid__ = local.heartbeat_daily_uid
      __panelId__      = local.heartbeat_panel_ids["store-metrics-age"]
    }
    labels = {
      metric_id = "store-metrics-age"
      severity  = "warning"
      service   = "serving-store"
    }
  }
}

# Serving store feed alerts, only where the pipelines feed the store
locals {
  serving_store_feed_tables = toset(["measurements", "macro_results", "uploads", "metadata_rows", "device_events"])

  # The heartbeat metric counting the gold rows each table is fed from. Uploads, the sheets' rows and
  # silver's device events have none, so a stall there shows only as a slow feed once rows arrive.
  serving_store_feed_gold_rows = {
    measurements  = "ExperimentRows"
    macro_results = "MacroResultRows"
  }
}

resource "grafana_rule_group" "serving_store_feed" {
  count = var.serving_store_feed_enabled ? 1 : 0

  provider           = grafana.amg
  name               = "Serving Store Feed"
  folder_uid         = grafana_folder.folder.uid
  interval_seconds   = 60
  disable_provenance = true

  # Catalog entry 120. The store's timer reports a p95 only while rows arrive, so silence is idle.
  dynamic "rule" {
    for_each = local.serving_store_feed_tables
    content {
      name      = "Serving Store Feed Slow: ${rule.key}"
      condition = "C"

      data {
        ref_id         = "A"
        query_type     = ""
        datasource_uid = grafana_data_source.cloudwatch_source.uid

        model = jsonencode({
          refId      = "A"
          region     = var.aws_region
          namespace  = "OpenJII/ServingStore"
          metricName = "FeedDeliveryP95Seconds"
          statistic  = "Maximum"
          period     = "60"
          dimensions = {
            Environment = var.environment
            Table       = rule.key
          }
        })

        relative_time_range {
          from = 300
          to   = 0
        }
      }

      data {
        ref_id         = "B"
        query_type     = ""
        datasource_uid = "__expr__"

        # The newest reading already covers five minutes of rows; a max over the window would hold
        # one late batch above the limit for longer than the rule waits. An idle window reduces to
        # NaN, which Grafana counts as firing, so it becomes 0.
        model = jsonencode({
          expression = "A"
          type       = "reduce"
          reducer    = "last"
          refId      = "B"
          settings = {
            mode             = "replaceNN"
            replaceWithValue = 0
          }
        })

        relative_time_range {
          from = 0
          to   = 0
        }
      }

      data {
        ref_id         = "C"
        query_type     = ""
        datasource_uid = "__expr__"

        model = jsonencode({
          expression = "$B > 60"
          type       = "math"
          refId      = "C"
        })

        relative_time_range {
          from = 0
          to   = 0
        }
      }

      no_data_state  = "OK"
      exec_err_state = "OK"
      for            = "5m"

      annotations = {
        description      = "For five minutes, the slowest twentieth of the rows reaching the serving store's ${rule.key} took over a minute from its source table's commit."
        summary          = "Serving store feed slow: ${rule.key}"
        runbook_url      = "${var.runbook_base_url}/docs/runbooks/store-feed-latency.md"
        __dashboardUid__ = local.heartbeat_daily_uid
        __panelId__      = local.heartbeat_panel_ids["store-feed-latency"]
      }
      labels = {
        metric_id = "store-feed-latency"
        severity  = "warning"
        service   = "serving-store"
      }
    }
  }

  # Catalog entry 121. Gold's count is stamped at the start of each closed half hour. The store's
  # count reaches 30 minutes further back than gold's, so whichever half hour is the newest in gold's
  # window, however its edges fall, the store's count covers all of it.
  dynamic "rule" {
    for_each = local.serving_store_feed_gold_rows
    content {
      name      = "Serving Store Feed Stalled: ${rule.key}"
      condition = "E"

      data {
        ref_id         = "A"
        query_type     = ""
        datasource_uid = grafana_data_source.cloudwatch_source.uid

        model = jsonencode({
          refId      = "A"
          region     = var.aws_region
          namespace  = "OpenJII/ServingStore"
          metricName = "FeedInsertedRows"
          statistic  = "Sum"
          period     = "300"
          dimensions = {
            Environment = var.environment
            Table       = rule.key
          }
        })

        relative_time_range {
          from = 6300
          to   = 0
        }
      }

      data {
        ref_id         = "B"
        query_type     = ""
        datasource_uid = "__expr__"

        model = jsonencode({
          expression = "A"
          type       = "reduce"
          reducer    = "sum"
          refId      = "B"
          settings = {
            mode             = "replaceNN"
            replaceWithValue = 0
          }
        })

        relative_time_range {
          from = 0
          to   = 0
        }
      }

      data {
        ref_id         = "C"
        query_type     = ""
        datasource_uid = grafana_data_source.cloudwatch_source.uid

        model = jsonencode({
          refId      = "C"
          region     = var.aws_region
          namespace  = "OpenJII/Data"
          metricName = rule.value
          statistic  = "Sum"
          period     = "1800"
          dimensions = {
            Environment = var.environment
          }
        })

        relative_time_range {
          from = 4500
          to   = 0
        }
      }

      data {
        ref_id         = "D"
        query_type     = ""
        datasource_uid = "__expr__"

        model = jsonencode({
          expression = "C"
          type       = "reduce"
          reducer    = "last"
          refId      = "D"
          settings = {
            mode             = "replaceNN"
            replaceWithValue = 0
          }
        })

        relative_time_range {
          from = 0
          to   = 0
        }
      }

      data {
        ref_id         = "E"
        query_type     = ""
        datasource_uid = "__expr__"

        model = jsonencode({
          expression = "$B < 1 && $D > 0"
          type       = "math"
          refId      = "E"
        })

        relative_time_range {
          from = 0
          to   = 0
        }
      }

      # A missing heartbeat count is the heartbeat's own alert, and a silent timer is the rule below.
      no_data_state  = "OK"
      exec_err_state = "OK"
      for            = "5m"

      annotations = {
        description      = "Gold's newest half hour gained ${rule.key} rows, and the serving store took none in 105 minutes: the feed has stalled."
        summary          = "Serving store feed stalled: ${rule.key}"
        runbook_url      = "${var.runbook_base_url}/docs/runbooks/store-feed-stalled.md"
        __dashboardUid__ = local.heartbeat_daily_uid
        __panelId__      = local.heartbeat_panel_ids["store-feed-stalled"]
      }
      labels = {
        metric_id = "store-feed-stalled"
        severity  = "warning"
        service   = "serving-store"
      }
    }
  }

  # Catalog entry 121 as well. The timer reports every table every minute, zeros included, so five
  # quiet minutes mean the timer or the store has stopped, and the stall rules above see nothing.
  rule {
    name      = "Serving Store Feed Timer Silent"
    condition = "C"

    data {
      ref_id         = "A"
      query_type     = ""
      datasource_uid = grafana_data_source.cloudwatch_source.uid

      model = jsonencode({
        refId      = "A"
        region     = var.aws_region
        namespace  = "OpenJII/ServingStore"
        metricName = "FeedInsertedRows"
        statistic  = "SampleCount"
        period     = "60"
        dimensions = {
          Environment = var.environment
          Table       = "measurements"
        }
      })

      relative_time_range {
        from = 300
        to   = 0
      }
    }

    data {
      ref_id         = "B"
      query_type     = ""
      datasource_uid = "__expr__"

      model = jsonencode({
        expression = "A"
        type       = "reduce"
        reducer    = "count"
        refId      = "B"
        settings = {
          mode             = "replaceNN"
          replaceWithValue = 0
        }
      })

      relative_time_range {
        from = 0
        to   = 0
      }
    }

    data {
      ref_id         = "C"
      query_type     = ""
      datasource_uid = "__expr__"

      model = jsonencode({
        expression = "$B < 1"
        type       = "math"
        refId      = "C"
      })

      relative_time_range {
        from = 0
        to   = 0
      }
    }

    no_data_state  = "Alerting"
    exec_err_state = "Alerting"
    for            = "1m"

    annotations = {
      description      = "No feed counts have arrived from the serving store's timer for five minutes: the timer or ClickHouse has stopped, so a stalled feed would go unseen."
      summary          = "Serving store feed timer silent"
      runbook_url      = "${var.runbook_base_url}/docs/runbooks/store-feed-stalled.md"
      __dashboardUid__ = local.heartbeat_daily_uid
      __panelId__      = local.heartbeat_panel_ids["store-feed-stalled"]
    }
    labels = {
      metric_id = "store-feed-stalled"
      severity  = "warning"
      service   = "serving-store"
    }
  }

  # Catalog entry 122. A refused row never stalls the feed, so only this says the store lacks it.
  dynamic "rule" {
    for_each = local.serving_store_feed_tables
    content {
      name      = "Serving Store Feed Rejected Rows: ${rule.key}"
      condition = "C"

      data {
        ref_id         = "A"
        query_type     = ""
        datasource_uid = grafana_data_source.cloudwatch_source.uid

        model = jsonencode({
          refId      = "A"
          region     = var.aws_region
          namespace  = "OpenJII/ServingStore"
          metricName = "FeedRejectedRows"
          statistic  = "Maximum"
          period     = "300"
          dimensions = {
            Environment = var.environment
            Table       = rule.key
          }
        })

        relative_time_range {
          from = 300
          to   = 0
        }
      }

      data {
        ref_id         = "B"
        query_type     = ""
        datasource_uid = "__expr__"

        model = jsonencode({
          expression = "A"
          type       = "reduce"
          reducer    = "max"
          refId      = "B"
          settings = {
            mode             = "replaceNN"
            replaceWithValue = 0
          }
        })

        relative_time_range {
          from = 0
          to   = 0
        }
      }

      data {
        ref_id         = "C"
        query_type     = ""
        datasource_uid = "__expr__"

        model = jsonencode({
          expression = "$B > 0"
          type       = "math"
          refId      = "C"
        })

        relative_time_range {
          from = 0
          to   = 0
        }
      }

      no_data_state  = "OK"
      exec_err_state = "OK"
      for            = "0m"

      annotations = {
        description      = "The serving store refused ${rule.key} rows in the last ten minutes; they are in store.feed_rejects, and the store lacks them until they are sent again."
        summary          = "Serving store refused rows: ${rule.key}"
        runbook_url      = "${var.runbook_base_url}/docs/runbooks/store-feed-rejects.md"
        __dashboardUid__ = local.heartbeat_daily_uid
        __panelId__      = local.heartbeat_panel_ids["store-feed-rejects"]
      }
      labels = {
        metric_id = "store-feed-rejects"
        severity  = "warning"
        service   = "serving-store"
      }
    }
  }
}

# Macro Sandbox Alerts
resource "grafana_rule_group" "macro_sandbox_health" {
  count = length(var.macro_sandbox_function_names) > 0 ? 1 : 0

  provider           = grafana.amg
  name               = "Macro Sandbox Health"
  folder_uid         = grafana_folder.folder.uid
  interval_seconds   = 60
  disable_provenance = true

  dynamic "rule" {
    for_each = var.macro_sandbox_function_names
    content {
      name      = "Macro Sandbox ${rule.key} Errors"
      condition = "C"

      data {
        ref_id         = "A"
        query_type     = ""
        datasource_uid = grafana_data_source.cloudwatch_source.uid

        model = jsonencode({
          refId      = "A"
          region     = var.aws_region
          namespace  = "AWS/Lambda"
          metricName = "Errors"
          statistic  = "Sum"
          period     = "300"
          dimensions = {
            FunctionName = rule.value
          }
        })

        relative_time_range {
          from = 300
          to   = 0
        }
      }

      data {
        ref_id         = "B"
        query_type     = ""
        datasource_uid = "__expr__"

        model = <<EOT
{"conditions":[{"evaluator":{"params":[0,0],"type":"gt"},"operator":{"type":"and"},"query":{"params":["A"]},"reducer":{"params":[],"type":"sum"},"type":"query"}],"datasource":{"name":"Expression","type":"__expr__","uid":"__expr__"},"expression":"A","hide":false,"intervalMs":1000,"maxDataPoints":43200,"reducer":"sum","refId":"B","type":"reduce"}
EOT

        relative_time_range {
          from = 0
          to   = 0
        }
      }

      data {
        ref_id         = "C"
        query_type     = ""
        datasource_uid = "__expr__"

        model = jsonencode({
          expression = "$B > 10"
          type       = "math"
          refId      = "C"
        })

        relative_time_range {
          from = 0
          to   = 0
        }
      }

      no_data_state  = "OK"
      exec_err_state = "OK"
      for            = "5m"

      annotations = {
        description      = "Macro sandbox ${rule.key} Lambda has more than 10 errors in the last 5 minutes"
        summary          = "Macro sandbox ${rule.key} error rate high"
        runbook_url      = "${var.runbook_base_url}/docs/runbooks/sandbox-errors.md"
        __dashboardUid__ = local.heartbeat_daily_uid
        __panelId__      = local.heartbeat_panel_ids["sandbox-errors"]
      }
      labels = {
        metric_id = "sandbox-errors"
        severity  = "warning"
        service   = "macro-sandbox"
      }
    }
  }

  dynamic "rule" {
    for_each = var.macro_sandbox_function_names
    content {
      name      = "Macro Sandbox ${rule.key} Throttles"
      condition = "C"

      data {
        ref_id         = "A"
        query_type     = ""
        datasource_uid = grafana_data_source.cloudwatch_source.uid

        model = jsonencode({
          refId      = "A"
          region     = var.aws_region
          namespace  = "AWS/Lambda"
          metricName = "Throttles"
          statistic  = "Sum"
          period     = "300"
          dimensions = {
            FunctionName = rule.value
          }
        })

        relative_time_range {
          from = 300
          to   = 0
        }
      }

      data {
        ref_id         = "B"
        query_type     = ""
        datasource_uid = "__expr__"

        model = <<EOT
{"conditions":[{"evaluator":{"params":[0,0],"type":"gt"},"operator":{"type":"and"},"query":{"params":["A"]},"reducer":{"params":[],"type":"sum"},"type":"query"}],"datasource":{"name":"Expression","type":"__expr__","uid":"__expr__"},"expression":"A","hide":false,"intervalMs":1000,"maxDataPoints":43200,"reducer":"sum","refId":"B","type":"reduce"}
EOT

        relative_time_range {
          from = 0
          to   = 0
        }
      }

      data {
        ref_id         = "C"
        query_type     = ""
        datasource_uid = "__expr__"

        model = jsonencode({
          expression = "$B > 0"
          type       = "math"
          refId      = "C"
        })

        relative_time_range {
          from = 0
          to   = 0
        }
      }

      no_data_state  = "OK"
      exec_err_state = "OK"
      for            = "5m"

      annotations = {
        description      = "Macro sandbox ${rule.key} Lambda is being throttled"
        summary          = "Macro sandbox ${rule.key} throttling detected"
        runbook_url      = "${var.runbook_base_url}/docs/runbooks/sandbox-throttles.md"
        __dashboardUid__ = local.heartbeat_daily_uid
        __panelId__      = local.heartbeat_panel_ids["sandbox-throttles"]
      }
      labels = {
        metric_id = "sandbox-throttles"
        severity  = "warning"
        service   = "macro-sandbox"
      }
    }
  }

  rule {
    name      = "Macro Sandbox Rejected Traffic"
    condition = "C"

    data {
      ref_id         = "A"
      query_type     = ""
      datasource_uid = grafana_data_source.cloudwatch_source.uid

      model = jsonencode({
        refId      = "A"
        region     = var.aws_region
        namespace  = "OpenJII/MacroSandbox"
        metricName = "MacroSandboxRejectedTraffic-${var.environment}"
        statistic  = "Sum"
        period     = "300"
      })

      relative_time_range {
        from = 300
        to   = 0
      }
    }

    data {
      ref_id         = "B"
      query_type     = ""
      datasource_uid = "__expr__"

      model = <<EOT
{"conditions":[{"evaluator":{"params":[0,0],"type":"gt"},"operator":{"type":"and"},"query":{"params":["A"]},"reducer":{"params":[],"type":"sum"},"type":"query"}],"datasource":{"name":"Expression","type":"__expr__","uid":"__expr__"},"expression":"A","hide":false,"intervalMs":1000,"maxDataPoints":43200,"reducer":"sum","refId":"B","type":"reduce"}
EOT

      relative_time_range {
        from = 0
        to   = 0
      }
    }

    data {
      ref_id         = "C"
      query_type     = ""
      datasource_uid = "__expr__"

      model = jsonencode({
        expression = "$B > 100"
        type       = "math"
        refId      = "C"
      })

      relative_time_range {
        from = 0
        to   = 0
      }
    }

    no_data_state  = "OK"
    exec_err_state = "OK"
    for            = "5m"

    annotations = {
      description      = "High rejected traffic from macro-sandbox isolated subnets — potential escape attempt"
      summary          = "Macro sandbox rejected VPC traffic anomaly"
      runbook_url      = "${var.runbook_base_url}/docs/runbooks/sandbox-blocked-connections.md"
      __dashboardUid__ = local.heartbeat_daily_uid
      __panelId__      = local.heartbeat_panel_ids["sandbox-blocked-connections"]
    }
    labels = {
      metric_id = "sandbox-blocked-connections"
      severity  = "warning"
      service   = "macro-sandbox"
      category  = "security"
    }
  }
}

# Calibration Sandbox Alerts
# A bench session produces a handful of invocations a day, so the macro sandbox's
# "more than 10 errors in 5 minutes" would never fire here. The thresholds below are
# set for that volume: one failure or one throttle is the feature being down.
resource "grafana_rule_group" "calibration_sandbox_health" {
  count = var.calibration_sandbox_function_name != "" ? 1 : 0

  provider           = grafana.amg
  name               = "Calibration Sandbox Health"
  folder_uid         = grafana_folder.folder.uid
  interval_seconds   = 60
  disable_provenance = true

  rule {
    name      = "Calibration Sandbox Errors"
    condition = "C"

    data {
      ref_id         = "A"
      query_type     = ""
      datasource_uid = grafana_data_source.cloudwatch_source.uid

      model = jsonencode({
        refId      = "A"
        region     = var.aws_region
        namespace  = "AWS/Lambda"
        metricName = "Errors"
        statistic  = "Sum"
        period     = "300"
        dimensions = {
          FunctionName = var.calibration_sandbox_function_name
        }
      })

      relative_time_range {
        from = 300
        to   = 0
      }
    }

    data {
      ref_id         = "B"
      query_type     = ""
      datasource_uid = "__expr__"

      model = <<EOT
{"conditions":[{"evaluator":{"params":[0,0],"type":"gt"},"operator":{"type":"and"},"query":{"params":["A"]},"reducer":{"params":[],"type":"sum"},"type":"query"}],"datasource":{"name":"Expression","type":"__expr__","uid":"__expr__"},"expression":"A","hide":false,"intervalMs":1000,"maxDataPoints":43200,"reducer":"sum","refId":"B","type":"reduce"}
EOT

      relative_time_range {
        from = 0
        to   = 0
      }
    }

    data {
      ref_id         = "C"
      query_type     = ""
      datasource_uid = "__expr__"

      model = jsonencode({
        expression = "$B > 0"
        type       = "math"
        refId      = "C"
      })

      relative_time_range {
        from = 0
        to   = 0
      }
    }

    # The handler answers every script fault itself, so a function error is the runtime
    # failing, and one is worth a page. The hold is one evaluation: with a 5-minute window
    # summed each minute, a 5-minute hold let a single error age out before it fired.
    no_data_state  = "OK"
    exec_err_state = "OK"
    for            = "1m"

    annotations = {
      description      = "Calibration sandbox Lambda has failed in the last 5 minutes"
      summary          = "Calibration sandbox errors"
      runbook_url      = "${var.runbook_base_url}/docs/runbooks/sandbox-errors.md"
      __dashboardUid__ = local.heartbeat_daily_uid
      __panelId__      = local.heartbeat_panel_ids["sandbox-errors"]
    }
    labels = {
      metric_id = "sandbox-errors"
      severity  = "warning"
      service   = "calibration-sandbox"
    }
  }

  rule {
    name      = "Calibration Sandbox Throttles"
    condition = "C"

    data {
      ref_id         = "A"
      query_type     = ""
      datasource_uid = grafana_data_source.cloudwatch_source.uid

      model = jsonencode({
        refId      = "A"
        region     = var.aws_region
        namespace  = "AWS/Lambda"
        metricName = "Throttles"
        statistic  = "Sum"
        period     = "300"
        dimensions = {
          FunctionName = var.calibration_sandbox_function_name
        }
      })

      relative_time_range {
        from = 300
        to   = 0
      }
    }

    data {
      ref_id         = "B"
      query_type     = ""
      datasource_uid = "__expr__"

      model = <<EOT
{"conditions":[{"evaluator":{"params":[0,0],"type":"gt"},"operator":{"type":"and"},"query":{"params":["A"]},"reducer":{"params":[],"type":"sum"},"type":"query"}],"datasource":{"name":"Expression","type":"__expr__","uid":"__expr__"},"expression":"A","hide":false,"intervalMs":1000,"maxDataPoints":43200,"reducer":"sum","refId":"B","type":"reduce"}
EOT

      relative_time_range {
        from = 0
        to   = 0
      }
    }

    data {
      ref_id         = "C"
      query_type     = ""
      datasource_uid = "__expr__"

      model = jsonencode({
        expression = "$B > 0"
        type       = "math"
        refId      = "C"
      })

      relative_time_range {
        from = 0
        to   = 0
      }
    }

    no_data_state  = "OK"
    exec_err_state = "OK"
    for            = "1m"

    annotations = {
      description      = "Calibration sandbox Lambda is being throttled, so a bench session cannot compute its coefficients"
      summary          = "Calibration sandbox throttling detected"
      runbook_url      = "${var.runbook_base_url}/docs/runbooks/sandbox-throttles.md"
      __dashboardUid__ = local.heartbeat_daily_uid
      __panelId__      = local.heartbeat_panel_ids["sandbox-throttles"]
    }
    labels = {
      metric_id = "sandbox-throttles"
      severity  = "warning"
      service   = "calibration-sandbox"
    }
  }

  rule {
    name      = "Calibration Sandbox Rejected Traffic"
    condition = "C"

    data {
      ref_id         = "A"
      query_type     = ""
      datasource_uid = grafana_data_source.cloudwatch_source.uid

      model = jsonencode({
        refId      = "A"
        region     = var.aws_region
        namespace  = "OpenJII/CalibrationSandbox"
        metricName = "CalibrationSandboxRejectedTraffic-${var.environment}"
        statistic  = "Sum"
        period     = "300"
      })

      relative_time_range {
        from = 300
        to   = 0
      }
    }

    data {
      ref_id         = "B"
      query_type     = ""
      datasource_uid = "__expr__"

      model = <<EOT
{"conditions":[{"evaluator":{"params":[0,0],"type":"gt"},"operator":{"type":"and"},"query":{"params":["A"]},"reducer":{"params":[],"type":"sum"},"type":"query"}],"datasource":{"name":"Expression","type":"__expr__","uid":"__expr__"},"expression":"A","hide":false,"intervalMs":1000,"maxDataPoints":43200,"reducer":"sum","refId":"B","type":"reduce"}
EOT

      relative_time_range {
        from = 0
        to   = 0
      }
    }

    data {
      ref_id         = "C"
      query_type     = ""
      datasource_uid = "__expr__"

      model = jsonencode({
        expression = "$B > 100"
        type       = "math"
        refId      = "C"
      })

      relative_time_range {
        from = 0
        to   = 0
      }
    }

    no_data_state  = "OK"
    exec_err_state = "OK"
    for            = "5m"

    annotations = {
      description      = "High rejected traffic from calibration-sandbox isolated subnets, a possible escape attempt"
      summary          = "Calibration sandbox rejected VPC traffic anomaly"
      runbook_url      = "${var.runbook_base_url}/docs/runbooks/sandbox-blocked-connections.md"
      __dashboardUid__ = local.heartbeat_daily_uid
      __panelId__      = local.heartbeat_panel_ids["sandbox-blocked-connections"]
    }
    labels = {
      metric_id = "sandbox-blocked-connections"
      severity  = "warning"
      service   = "calibration-sandbox"
      category  = "security"
    }
  }
}

# Ingest Path Alerts
#
# The loop Critical Flows calls the one that must always work had no Grafana rule at all:
# every existing group watches ECS, ALB, CloudFront, Route53, Lambda or RDS. These three
# cover the catalog's ingest entries 2, 8 and 9.
#
# Thresholds here are deliberately not the catalog's. The catalog answers "was yesterday
# unusual" over 24h for the daily report; these answer "is it broken right now" over minutes.
# The drift test pairs the two on identity and severity, never on numbers.
resource "grafana_rule_group" "ingest_path" {
  provider         = grafana.amg
  name             = "Ingest Path"
  folder_uid       = grafana_folder.folder.uid
  interval_seconds = 300

  # Catalog entry 2. A message the broker accepted and then failed to deliver is the one
  # ingest failure that loses data rather than delaying it.
  #
  # The catalog alarms on any nonzero, which is right for a morning report. Compiled here
  # verbatim it would page on a single retryable failure, because a trailing sum stays
  # above zero for every evaluation the failure remains in window. So this fires on
  # sustained loss and the daily report's tile still counts every single failure.
  rule {
    name      = "Ingest Forwarding Failures"
    condition = "C"

    data {
      ref_id         = "A"
      query_type     = ""
      datasource_uid = grafana_data_source.cloudwatch_source.uid

      # Published per rule and action, so matchExact false with no dimensions is what
      # covers every rule without naming them, and each series alerts on its own.
      model = jsonencode({
        refId      = "A"
        region     = var.aws_region
        namespace  = "AWS/IoT"
        metricName = "Failure"
        statistic  = "Sum"
        dimensions = {}
        matchExact = false
      })

      relative_time_range {
        from = 900
        to   = 0
      }
    }

    data {
      ref_id         = "B"
      query_type     = ""
      datasource_uid = "__expr__"

      model = jsonencode({
        expression = "A"
        type       = "reduce"
        reducer    = "sum"
        refId      = "B"
        settings = {
          mode             = "replaceNN"
          replaceWithValue = 0
        }
      })

      relative_time_range {
        from = 0
        to   = 0
      }
    }

    data {
      ref_id         = "C"
      query_type     = ""
      datasource_uid = "__expr__"

      model = jsonencode({
        expression = "$B > 5"
        type       = "math"
        refId      = "C"
      })

      relative_time_range {
        from = 0
        to   = 0
      }
    }

    # No failures published is the healthy case for a counter, not an unknown one.
    no_data_state  = "OK"
    exec_err_state = "OK"
    for            = "5m"

    annotations = {
      description      = "IoT rule actions are failing to forward accepted messages; this loses data rather than delaying it."
      summary          = "Ingest forwarding failures on the IoT rule engine"
      runbook_url      = "${var.runbook_base_url}/docs/runbooks/ingest-forwarding-failures.md"
      __dashboardUid__ = local.heartbeat_daily_uid
      __panelId__      = local.heartbeat_panel_ids["ingest-forwarding-failures"]
    }
    labels = {
      severity  = "critical"
      service   = "ingest"
      metric_id = "ingest-forwarding-failures"
    }
  }

  # Catalog entry 8. Nothing is lost while the age stays under the stream's 24h
  # retention, but everything downstream is behind by the age shown.
  rule {
    name      = "Ingest Lag"
    condition = "C"

    data {
      ref_id         = "A"
      query_type     = ""
      datasource_uid = grafana_data_source.cloudwatch_source.uid

      model = jsonencode({
        refId      = "A"
        region     = var.aws_region
        namespace  = "AWS/Kinesis"
        metricName = "GetRecords.IteratorAgeMilliseconds"
        statistic  = "Maximum"
        dimensions = {
          StreamName = var.kinesis_stream_name
        }
      })

      # An hour, because the series only exists while a consumer is polling. A five
      # minute window would evaluate NoData most of the time and never hold a state
      # long enough for `for` to elapse.
      relative_time_range {
        from = 3600
        to   = 0
      }
    }

    data {
      ref_id         = "B"
      query_type     = ""
      datasource_uid = "__expr__"

      model = jsonencode({
        expression = "A"
        type       = "reduce"
        reducer    = "last"
        refId      = "B"
        settings = {
          mode = "dropNN"
        }
      })

      relative_time_range {
        from = 0
        to   = 0
      }
    }

    data {
      ref_id         = "C"
      query_type     = ""
      datasource_uid = "__expr__"

      model = jsonencode({
        expression = "$B > ${var.ingest_lag_threshold_ms}"
        type       = "math"
        refId      = "C"
      })

      relative_time_range {
        from = 0
        to   = 0
      }
    }

    # A consumer that dies completely stops publishing this metric, so absence is the
    # one case this rule cannot see. Ingest Stalled, which reads bronze beside the
    # stream's incoming records, is what notices that consumer.
    no_data_state  = "OK"
    exec_err_state = "OK"
    for            = "15m"

    annotations = {
      description      = "Kinesis iterator age is above the environment's tolerance: the consumer is not keeping up or is not running."
      summary          = "Ingest lag climbing on the data ingest stream"
      runbook_url      = "${var.runbook_base_url}/docs/runbooks/ingest-lag.md"
      __dashboardUid__ = local.heartbeat_daily_uid
      __panelId__      = local.heartbeat_panel_ids["ingest-lag"]
    }
    labels = {
      severity  = "warning"
      service   = "ingest"
      metric_id = "ingest-lag"
    }
  }

  # Catalog entry 9. A throttled write is a dropped record once the rule stops retrying.
  rule {
    name      = "Kinesis Write Throttling"
    condition = "C"

    data {
      ref_id         = "A"
      query_type     = ""
      datasource_uid = grafana_data_source.cloudwatch_source.uid

      model = jsonencode({
        refId      = "A"
        region     = var.aws_region
        namespace  = "AWS/Kinesis"
        metricName = "WriteProvisionedThroughputExceeded"
        statistic  = "Sum"
        dimensions = {
          StreamName = var.kinesis_stream_name
        }
      })

      relative_time_range {
        from = 900
        to   = 0
      }
    }

    data {
      ref_id         = "B"
      query_type     = ""
      datasource_uid = "__expr__"

      model = jsonencode({
        expression = "A"
        type       = "reduce"
        reducer    = "sum"
        refId      = "B"
        settings = {
          mode             = "replaceNN"
          replaceWithValue = 0
        }
      })

      relative_time_range {
        from = 0
        to   = 0
      }
    }

    data {
      ref_id         = "C"
      query_type     = ""
      datasource_uid = "__expr__"

      model = jsonencode({
        expression = "$B > 0"
        type       = "math"
        refId      = "C"
      })

      relative_time_range {
        from = 0
        to   = 0
      }
    }

    no_data_state  = "OK"
    exec_err_state = "OK"
    for            = "10m"

    annotations = {
      description      = "Writes into the ingest stream are being rejected for exceeding provisioned throughput; what the rule cannot place is dropped."
      summary          = "Kinesis write throttling on the data ingest stream"
      runbook_url      = "${var.runbook_base_url}/docs/runbooks/kinesis-write-throttling.md"
      __dashboardUid__ = local.heartbeat_daily_uid
      __panelId__      = local.heartbeat_panel_ids["kinesis-write-throttling"]
    }
    labels = {
      severity  = "warning"
      service   = "ingest"
      metric_id = "kinesis-write-throttling"
    }
  }

  # Catalog entry 89. Devices publishing while bronze has written no rows for an
  # hour: the consumer died or runs without writing. Kinesis keeps records for 24 hours, so
  # this is data held up rather than lost. It also covers a consumer that died entirely,
  # which Ingest Lag reads as no data.
  #
  # The export measures idle time every half hour, so a reading can be 35 minutes old. Only
  # device publishes accepted 45 to 60 minutes ago count: they came after bronze's last write (the
  # reading says over 60 minutes ago) and at least five minutes before the reading, so bronze
  # had time to take them. Newer ones would fire it on a stale reading after a quiet spell. The
  # count is MQTT only, so the ingest health check, which publishes over HTTP and which bronze
  # drops from raw_data, never stands for a device's publish.
  rule {
    name      = "Ingest Stalled"
    condition = "E"

    data {
      ref_id         = "A"
      query_type     = ""
      datasource_uid = grafana_data_source.cloudwatch_source.uid

      model = jsonencode({
        refId      = "A"
        region     = var.aws_region
        namespace  = "OpenJII/Data"
        metricName = "IngestIdleMinutes"
        statistic  = "Maximum"
        dimensions = {
          Environment = var.environment
        }
      })

      relative_time_range {
        from = 2400
        to   = 0
      }
    }
    data {
      ref_id         = "B"
      query_type     = ""
      datasource_uid = "__expr__"

      model = jsonencode({
        expression = "A"
        type       = "reduce"
        reducer    = "last"
        refId      = "B"
        settings = {
          mode = "dropNN"
        }
      })

      relative_time_range {
        from = 0
        to   = 0
      }
    }
    data {
      ref_id         = "C"
      query_type     = ""
      datasource_uid = grafana_data_source.cloudwatch_source.uid

      model = jsonencode({
        refId      = "C"
        region     = var.aws_region
        namespace  = "AWS/IoT"
        metricName = "PublishIn.Success"
        statistic  = "Sum"
        dimensions = {
          Protocol = "MQTT"
        }
      })

      relative_time_range {
        from = 3600
        to   = 2700
      }
    }
    data {
      ref_id         = "D"
      query_type     = ""
      datasource_uid = "__expr__"

      model = jsonencode({
        expression = "C"
        type       = "reduce"
        reducer    = "sum"
        refId      = "D"
        settings = {
          mode             = "replaceNN"
          replaceWithValue = 0
        }
      })

      relative_time_range {
        from = 0
        to   = 0
      }
    }
    data {
      ref_id         = "E"
      query_type     = ""
      datasource_uid = "__expr__"

      model = jsonencode({
        expression = "$B > 60 && $D > 0"
        type       = "math"
        refId      = "E"
      })

      relative_time_range {
        from = 0
        to   = 0
      }
    }
    no_data_state  = "OK"
    exec_err_state = "OK"
    for            = "10m"

    annotations = {
      description      = "Devices have been publishing while bronze has written nothing for over an hour; measurements are held up in Kinesis, which keeps them ${var.kinesis_retention_hours} hours."
      summary          = "Ingest stalled: devices publishing, bronze not writing"
      runbook_url      = "${var.runbook_base_url}/docs/runbooks/ingest-idle.md"
      __dashboardUid__ = local.heartbeat_daily_uid
      __panelId__      = local.heartbeat_panel_ids["ingest-idle"]
    }
    labels = {
      severity  = "warning"
      service   = "ingest"
      metric_id = "ingest-idle"
    }
  }

  # Catalog entry 91. IoT Core refusing publishes outright: a device not allowed on its topic,
  # or a message over a broker limit such as 128 KiB. The sender is never told. Prod refuses a
  # few every hour, so this fires on a burst (100 in five minutes), like the auth storm of
  # 16 to 19 September, and the daily trickle stays a level on the report.
  rule {
    name      = "Refused Publish Burst"
    condition = "C"

    data {
      ref_id         = "A"
      query_type     = ""
      datasource_uid = grafana_data_source.cloudwatch_source.uid

      model = jsonencode({
        refId            = "A"
        region           = var.aws_region
        namespace        = "AWS/IoT"
        queryMode        = "Metrics"
        metricQueryType  = 0
        metricEditorMode = 1
        statistic        = "Sum"
        period           = "300"
        id               = "refused"
        expression       = "SUM(SEARCH('{AWS/IoT,Protocol} MetricName=\"PublishIn.AuthError\" OR MetricName=\"PublishIn.ClientError\" OR MetricName=\"PublishIn.ServerError\" OR MetricName=\"PublishIn.Throttle\"', 'Sum', 300))"
      })

      relative_time_range {
        from = 600
        to   = 0
      }
    }
    data {
      ref_id         = "B"
      query_type     = ""
      datasource_uid = "__expr__"

      model = jsonencode({
        expression = "A"
        type       = "reduce"
        reducer    = "max"
        refId      = "B"
        settings = {
          mode             = "replaceNN"
          replaceWithValue = 0
        }
      })

      relative_time_range {
        from = 0
        to   = 0
      }
    }
    data {
      ref_id         = "C"
      query_type     = ""
      datasource_uid = "__expr__"

      model = jsonencode({
        expression = "$B > 100"
        type       = "math"
        refId      = "C"
      })

      relative_time_range {
        from = 0
        to   = 0
      }
    }
    no_data_state  = "OK"
    exec_err_state = "OK"
    for            = "10m"

    annotations = {
      description      = "IoT Core has refused more than 100 publishes in five minutes; those messages never reached the platform and their senders were not told why."
      summary          = "Burst of publishes refused by IoT Core"
      runbook_url      = "${var.runbook_base_url}/docs/runbooks/rejected-publishes.md"
      __dashboardUid__ = local.heartbeat_daily_uid
      __panelId__      = local.heartbeat_panel_ids["rejected-publishes"]
    }
    labels = {
      severity  = "warning"
      service   = "ingest"
      metric_id = "rejected-publishes"
    }
  }
}

# Monitoring Self Health
#
# The forwarder is what carries lakehouse signals into CloudWatch. If it throws, every
# lakehouse panel and rule goes quiet at once, and nothing else would say so.
resource "grafana_rule_group" "monitoring_self_health" {
  count = var.metrics_forwarder_function_name != "" ? 1 : 0

  provider         = grafana.amg
  name             = "Monitoring Self Health"
  folder_uid       = grafana_folder.folder.uid
  interval_seconds = 300

  rule {
    name      = "Metrics Forwarder Errors"
    condition = "C"

    data {
      ref_id         = "A"
      query_type     = ""
      datasource_uid = grafana_data_source.cloudwatch_source.uid

      model = jsonencode({
        refId      = "A"
        region     = var.aws_region
        namespace  = "AWS/Lambda"
        metricName = "Errors"
        statistic  = "Sum"
        dimensions = {
          FunctionName = var.metrics_forwarder_function_name
        }
      })

      relative_time_range {
        from = 3600
        to   = 0
      }
    }

    data {
      ref_id         = "B"
      query_type     = ""
      datasource_uid = "__expr__"

      model = jsonencode({
        expression = "A"
        type       = "reduce"
        reducer    = "sum"
        refId      = "B"
        settings = {
          mode             = "replaceNN"
          replaceWithValue = 0
        }
      })

      relative_time_range {
        from = 0
        to   = 0
      }
    }

    data {
      ref_id         = "C"
      query_type     = ""
      datasource_uid = "__expr__"

      model = jsonencode({
        expression = "$B > 0"
        type       = "math"
        refId      = "C"
      })

      relative_time_range {
        from = 0
        to   = 0
      }
    }

    no_data_state  = "OK"
    exec_err_state = "OK"
    for            = "5m"

    annotations = {
      description      = "The metrics forwarder threw. Heartbeat files are still in S3, but every lakehouse tile on the daily report goes quiet until this clears."
      summary          = "Metrics forwarder is failing to publish"
      runbook_url      = "${var.runbook_base_url}/docs/runbooks/metrics-forwarder-errors.md"
      __dashboardUid__ = local.heartbeat_daily_uid
      __panelId__      = local.heartbeat_panel_ids["metrics-forwarder-errors"]
    }
    labels = {
      severity  = "warning"
      service   = "monitoring"
      metric_id = "metrics-forwarder-errors"
    }
  }
}

# The cost publisher is the only producer of what AWS bills. A run that throws publishes nothing, and
# the Cost dashboard keeps showing its last figures as though they were current.
resource "grafana_rule_group" "cost_publisher_health" {
  count = var.cost_publisher_function_name != "" ? 1 : 0

  provider         = grafana.amg
  name             = "Cost Publisher Health"
  folder_uid       = grafana_folder.folder.uid
  interval_seconds = 300

  rule {
    name      = "Cost Publisher Errors"
    condition = "C"

    data {
      ref_id         = "A"
      query_type     = ""
      datasource_uid = grafana_data_source.cloudwatch_source.uid

      model = jsonencode({
        refId      = "A"
        region     = var.aws_region
        namespace  = "AWS/Lambda"
        metricName = "Errors"
        statistic  = "Sum"
        dimensions = {
          FunctionName = var.cost_publisher_function_name
        }
      })

      relative_time_range {
        from = 3600
        to   = 0
      }
    }

    data {
      ref_id         = "B"
      query_type     = ""
      datasource_uid = "__expr__"

      model = jsonencode({
        expression = "A"
        type       = "reduce"
        reducer    = "sum"
        refId      = "B"
        settings = {
          mode             = "replaceNN"
          replaceWithValue = 0
        }
      })

      relative_time_range {
        from = 0
        to   = 0
      }
    }

    data {
      ref_id         = "C"
      query_type     = ""
      datasource_uid = "__expr__"

      model = jsonencode({
        expression = "$B > 0"
        type       = "math"
        refId      = "C"
      })

      relative_time_range {
        from = 0
        to   = 0
      }
    }

    no_data_state  = "OK"
    exec_err_state = "OK"
    for            = "5m"

    annotations = {
      description      = "The cost publisher threw, so the run published nothing. The Cost dashboard and the weekly report's Cost section keep showing the last figures that landed."
      summary          = "Cost publisher is failing to publish"
      runbook_url      = "${var.runbook_base_url}/docs/runbooks/cost-publisher-errors.md"
      __dashboardUid__ = local.heartbeat_daily_uid
      __panelId__      = local.heartbeat_panel_ids["cost-publisher-errors"]
    }
    labels = {
      severity  = "warning"
      service   = "monitoring"
      metric_id = "cost-publisher-errors"
    }
  }
}

resource "grafana_rule_group" "metrics_publisher_health" {
  count = var.metrics_publisher_function_name != "" ? 1 : 0

  provider         = grafana.amg
  name             = "Metrics Publisher Health"
  folder_uid       = grafana_folder.folder.uid
  interval_seconds = 300

  rule {
    name      = "Metrics Publisher Errors"
    condition = "C"

    data {
      ref_id         = "A"
      query_type     = ""
      datasource_uid = grafana_data_source.cloudwatch_source.uid

      model = jsonencode({
        refId      = "A"
        region     = var.aws_region
        namespace  = "AWS/Lambda"
        metricName = "Errors"
        statistic  = "Sum"
        dimensions = {
          FunctionName = var.metrics_publisher_function_name
        }
      })

      relative_time_range {
        from = 3600
        to   = 0
      }
    }

    data {
      ref_id         = "B"
      query_type     = ""
      datasource_uid = "__expr__"

      model = jsonencode({
        expression = "A"
        type       = "reduce"
        reducer    = "sum"
        refId      = "B"
        settings = {
          mode             = "replaceNN"
          replaceWithValue = 0
        }
      })

      relative_time_range {
        from = 0
        to   = 0
      }
    }

    data {
      ref_id         = "C"
      query_type     = ""
      datasource_uid = "__expr__"

      model = jsonencode({
        expression = "$B > 0"
        type       = "math"
        refId      = "C"
      })

      relative_time_range {
        from = 0
        to   = 0
      }
    }

    no_data_state  = "OK"
    exec_err_state = "OK"
    for            = "5m"

    annotations = {
      description      = "The metrics publisher threw, so this week's database counts did not reach CloudWatch, and the weekly report's New researchers, Researchers, Experiments created, Researchers who exported and Researchers who uploaded tiles read no data for the week."
      summary          = "Metrics publisher is failing to publish"
      runbook_url      = "${var.runbook_base_url}/docs/runbooks/metrics-publisher-errors.md"
      __dashboardUid__ = local.heartbeat_daily_uid
      __panelId__      = local.heartbeat_panel_ids["metrics-publisher-errors"]
    }
    labels = {
      severity  = "warning"
      service   = "monitoring"
      metric_id = "metrics-publisher-errors"
    }
  }
}

# A synthetic message goes through the real ingest rule every minute and lands in its own bronze
# table, so these are the only signals that the whole path works at a quiet hour. Left out until
# alerting is on and where the publisher is not deployed, since its age would read No data and fire.
resource "grafana_rule_group" "ingest_healthcheck_health" {
  count = var.ingest_healthcheck_alerting && var.ingest_healthcheck_function_name != "" ? 1 : 0

  provider         = grafana.amg
  name             = "Ingest Health Check"
  folder_uid       = grafana_folder.folder.uid
  interval_seconds = 300

  # Catalog entry 132. The heartbeat export reads minutes since the newest message reached Kinesis,
  # every half hour, so the reading is never newer than that. No message in the table, or no export
  # reporting one, is No data, which is as bad as a stale one.
  rule {
    name      = "Ingest Health Check Stalled"
    condition = "C"

    data {
      ref_id         = "A"
      query_type     = ""
      datasource_uid = grafana_data_source.cloudwatch_source.uid

      model = jsonencode({
        refId      = "A"
        region     = var.aws_region
        namespace  = "OpenJII/Data"
        metricName = "HealthcheckAgeMinutes"
        statistic  = "Maximum"
        dimensions = {
          Environment = var.environment
        }
      })

      relative_time_range {
        from = local.heartbeat_dead_man_window_minutes * 60
        to   = 0
      }
    }

    data {
      ref_id         = "B"
      query_type     = ""
      datasource_uid = "__expr__"

      model = jsonencode({
        expression = "A"
        type       = "reduce"
        reducer    = "last"
        refId      = "B"
        settings = {
          mode = "dropNN"
        }
      })

      relative_time_range {
        from = 0
        to   = 0
      }
    }

    data {
      ref_id         = "C"
      query_type     = ""
      datasource_uid = "__expr__"

      model = jsonencode({
        expression = "$B > 45"
        type       = "math"
        refId      = "C"
      })

      relative_time_range {
        from = 0
        to   = 0
      }
    }

    no_data_state  = "Alerting"
    exec_err_state = "Alerting"
    for            = "15m"

    annotations = {
      description      = "No ingest health check message has reached the lakehouse for over 45 minutes, or the heartbeat export has not reported one. A message sent through the real ingest rule every minute is the one signal that the whole path from the IoT broker to bronze works at a quiet hour, so measurements may be delayed or lost."
      summary          = "Ingest health check has stopped arriving"
      runbook_url      = "${var.runbook_base_url}/docs/runbooks/ingest-healthcheck-age.md"
      __dashboardUid__ = local.heartbeat_daily_uid
      __panelId__      = local.heartbeat_panel_ids["ingest-healthcheck-age"]
    }
    labels = {
      severity  = "critical"
      service   = "ingest"
      metric_id = "ingest-healthcheck-age"
    }
  }

  # Catalog entry 134. The publisher runs every minute without retries, so one failed run is
  # noise and a few in a row mean it is broken, which the stalled rule would read as the path.
  rule {
    name      = "Ingest Health Check Publisher Errors"
    condition = "C"

    data {
      ref_id         = "A"
      query_type     = ""
      datasource_uid = grafana_data_source.cloudwatch_source.uid

      model = jsonencode({
        refId      = "A"
        region     = var.aws_region
        namespace  = "AWS/Lambda"
        metricName = "Errors"
        statistic  = "Sum"
        dimensions = {
          FunctionName = var.ingest_healthcheck_function_name
        }
      })

      relative_time_range {
        from = 300
        to   = 0
      }
    }

    data {
      ref_id         = "B"
      query_type     = ""
      datasource_uid = "__expr__"

      model = jsonencode({
        expression = "A"
        type       = "reduce"
        reducer    = "sum"
        refId      = "B"
        settings = {
          mode             = "replaceNN"
          replaceWithValue = 0
        }
      })

      relative_time_range {
        from = 0
        to   = 0
      }
    }

    data {
      ref_id         = "C"
      query_type     = ""
      datasource_uid = "__expr__"

      model = jsonencode({
        expression = "$B > 2"
        type       = "math"
        refId      = "C"
      })

      relative_time_range {
        from = 0
        to   = 0
      }
    }

    no_data_state  = "OK"
    exec_err_state = "OK"
    for            = "5m"

    annotations = {
      description      = "The ingest health check publisher failed more than twice in five minutes, so the check no longer says whether the ingest path works. While this fires, read a stalled health check as the publisher, not the path."
      summary          = "Ingest health check publisher is failing"
      runbook_url      = "${var.runbook_base_url}/docs/runbooks/ingest-healthcheck-errors.md"
      __dashboardUid__ = local.heartbeat_daily_uid
      __panelId__      = local.heartbeat_panel_ids["ingest-healthcheck-errors"]
    }
    labels = {
      severity  = "warning"
      service   = "monitoring"
      metric_id = "ingest-healthcheck-errors"
    }
  }
}

resource "grafana_rule_group" "status_publisher_health" {
  count = var.status_publisher_function_name != "" ? 1 : 0

  provider         = grafana.amg
  name             = "Status Publisher Health"
  folder_uid       = grafana_folder.folder.uid
  interval_seconds = 300

  # Catalog entry 135. A failed run is not retried and the next one records its minute as unknown,
  # so one failure is noise and a few in five minutes, still there at the next check, mean the page
  # is going stale.
  rule {
    name      = "Status Publisher Errors"
    condition = "C"

    data {
      ref_id         = "A"
      query_type     = ""
      datasource_uid = grafana_data_source.cloudwatch_source.uid

      model = jsonencode({
        refId      = "A"
        region     = var.aws_region
        namespace  = "AWS/Lambda"
        metricName = "Errors"
        statistic  = "Sum"
        dimensions = {
          FunctionName = var.status_publisher_function_name
        }
      })

      relative_time_range {
        from = 300
        to   = 0
      }
    }

    data {
      ref_id         = "B"
      query_type     = ""
      datasource_uid = "__expr__"

      model = jsonencode({
        expression = "A"
        type       = "reduce"
        reducer    = "sum"
        refId      = "B"
        settings = {
          mode             = "replaceNN"
          replaceWithValue = 0
        }
      })

      relative_time_range {
        from = 0
        to   = 0
      }
    }

    data {
      ref_id         = "C"
      query_type     = ""
      datasource_uid = "__expr__"

      model = jsonencode({
        expression = "$B > 2"
        type       = "math"
        refId      = "C"
      })

      relative_time_range {
        from = 0
        to   = 0
      }
    }

    no_data_state  = "OK"
    exec_err_state = "OK"
    for            = "5m"

    annotations = {
      description      = "The status publisher keeps failing, so the status page or its incident notes are going stale."
      summary          = "Status publisher is failing to publish"
      runbook_url      = "${var.runbook_base_url}/docs/runbooks/status-publisher-errors.md"
      __dashboardUid__ = local.heartbeat_daily_uid
      __panelId__      = local.heartbeat_panel_ids["status-publisher-errors"]
    }
    labels = {
      severity  = "warning"
      service   = "monitoring"
      metric_id = "status-publisher-errors"
    }
  }

  # Catalog entry 136. A function that is never invoked reports no errors, so the rule above stays
  # quiet through the very failure that matters most. Silence is the signal: no datapoints alert,
  # and so do fewer than three runs in five minutes, held at the next check.
  rule {
    name      = "Status Publisher Stopped"
    condition = "C"

    data {
      ref_id         = "A"
      query_type     = ""
      datasource_uid = grafana_data_source.cloudwatch_source.uid

      model = jsonencode({
        refId      = "A"
        region     = var.aws_region
        namespace  = "AWS/Lambda"
        metricName = "Invocations"
        statistic  = "Sum"
        dimensions = {
          FunctionName = var.status_publisher_function_name
        }
      })

      relative_time_range {
        from = 300
        to   = 0
      }
    }

    data {
      ref_id         = "B"
      query_type     = ""
      datasource_uid = "__expr__"

      model = jsonencode({
        expression = "A"
        type       = "reduce"
        reducer    = "sum"
        refId      = "B"
        settings = {
          mode             = "replaceNN"
          replaceWithValue = 0
        }
      })

      relative_time_range {
        from = 0
        to   = 0
      }
    }

    data {
      ref_id         = "C"
      query_type     = ""
      datasource_uid = "__expr__"

      model = jsonencode({
        expression = "$B < 3"
        type       = "math"
        refId      = "C"
      })

      relative_time_range {
        from = 0
        to   = 0
      }
    }

    no_data_state  = "Alerting"
    exec_err_state = "Alerting"
    for            = "5m"

    annotations = {
      description      = "The status publisher ran fewer than three times in five minutes at two checks in a row, so the public status page has stopped updating."
      summary          = "Status publisher is not running"
      runbook_url      = "${var.runbook_base_url}/docs/runbooks/status-publisher-stopped.md"
      __dashboardUid__ = local.heartbeat_daily_uid
      __panelId__      = local.heartbeat_panel_ids["status-publisher-stopped"]
    }
    labels = {
      severity  = "warning"
      service   = "monitoring"
      metric_id = "status-publisher-stopped"
    }
  }
}

resource "grafana_rule_group" "sign_in_and_exports" {
  provider         = grafana.amg
  name             = "Sign-in and Exports"
  folder_uid       = grafana_folder.folder.uid
  interval_seconds = 300

  # Catalog entry 146. The backend only publishes on a failure, so no data is a quiet hour.
  rule {
    name      = "Exports Failing"
    condition = "C"

    data {
      ref_id         = "A"
      query_type     = ""
      datasource_uid = grafana_data_source.cloudwatch_source.uid

      model = jsonencode({
        refId      = "A"
        region     = var.aws_region
        namespace  = "OpenJII/Backend"
        metricName = "ExportsFailed"
        statistic  = "Sum"
        dimensions = {
          Environment = var.environment
          Cause       = "platform"
        }
      })

      relative_time_range {
        from = 3600
        to   = 0
      }
    }

    data {
      ref_id         = "B"
      query_type     = ""
      datasource_uid = "__expr__"

      model = jsonencode({
        expression = "A"
        type       = "reduce"
        reducer    = "sum"
        refId      = "B"
        settings = {
          mode             = "replaceNN"
          replaceWithValue = 0
        }
      })

      relative_time_range {
        from = 0
        to   = 0
      }
    }

    data {
      ref_id         = "C"
      query_type     = ""
      datasource_uid = "__expr__"

      model = jsonencode({
        expression = "$B > 0"
        type       = "math"
        refId      = "C"
      })

      relative_time_range {
        from = 0
        to   = 0
      }
    }

    no_data_state  = "OK"
    exec_err_state = "OK"
    for            = "5m"

    annotations = {
      description      = "An export failed for a reason on our side in the last hour. Three in an hour show Platform degraded on the status page."
      summary          = "Exports are failing on our side"
      runbook_url      = "${var.runbook_base_url}/docs/runbooks/exports-failed.md"
      __dashboardUid__ = local.heartbeat_daily_uid
      __panelId__      = local.heartbeat_panel_ids["exports-failed"]
    }
    labels = {
      severity  = "warning"
      service   = "backend"
      metric_id = "exports-failed"
    }
  }

  # Catalog entry 147. A log metric filter counts these, so the count has no dimensions.
  rule {
    name      = "Sign-in Emails Failing"
    condition = "C"

    data {
      ref_id         = "A"
      query_type     = ""
      datasource_uid = grafana_data_source.cloudwatch_source.uid

      model = jsonencode({
        refId      = "A"
        region     = var.aws_region
        namespace  = "OpenJII/Backend"
        metricName = "SignInEmailsFailed"
        statistic  = "Sum"
        dimensions = {}
      })

      relative_time_range {
        from = 900
        to   = 0
      }
    }

    data {
      ref_id         = "B"
      query_type     = ""
      datasource_uid = "__expr__"

      model = jsonencode({
        expression = "A"
        type       = "reduce"
        reducer    = "sum"
        refId      = "B"
        settings = {
          mode             = "replaceNN"
          replaceWithValue = 0
        }
      })

      relative_time_range {
        from = 0
        to   = 0
      }
    }

    data {
      ref_id         = "C"
      query_type     = ""
      datasource_uid = "__expr__"

      model = jsonencode({
        expression = "$B > 0"
        type       = "math"
        refId      = "C"
      })

      relative_time_range {
        from = 0
        to   = 0
      }
    }

    no_data_state  = "OK"
    exec_err_state = "OK"
    for            = "5m"

    annotations = {
      description      = "A sign-in code email failed to send in the last 15 minutes. Three in 15 minutes show Platform degraded on the status page."
      summary          = "Sign-in code emails are failing"
      runbook_url      = "${var.runbook_base_url}/docs/runbooks/sign-in-emails-failed.md"
      __dashboardUid__ = local.heartbeat_daily_uid
      __panelId__      = local.heartbeat_panel_ids["sign-in-emails-failed"]
    }
    labels = {
      severity  = "warning"
      service   = "backend"
      metric_id = "sign-in-emails-failed"
    }
  }
}

resource "grafana_rule_group" "external_agents" {
  provider         = grafana.amg
  name             = "External Agents"
  folder_uid       = grafana_folder.folder.uid
  interval_seconds = 300

  # Catalog entry 153. Metric filters count the backend's "MCP call" lines, all of them and the
  # failed ones. A refusal is the agent's side and is left out. Below ten calls an hour, two failures
  # would be a fifth and page someone over what two researchers saw.
  rule {
    name      = "External Agent Calls Failing"
    condition = "E"

    data {
      ref_id         = "A"
      query_type     = ""
      datasource_uid = grafana_data_source.cloudwatch_source.uid

      model = jsonencode({
        refId      = "A"
        region     = var.aws_region
        namespace  = "OpenJII/Backend"
        metricName = "McpCallsFailed"
        statistic  = "Sum"
        period     = "300"
        dimensions = {}
      })

      relative_time_range {
        from = 3600
        to   = 0
      }
    }

    data {
      ref_id         = "C"
      query_type     = ""
      datasource_uid = grafana_data_source.cloudwatch_source.uid

      model = jsonencode({
        refId      = "C"
        region     = var.aws_region
        namespace  = "OpenJII/Backend"
        metricName = "McpCalls"
        statistic  = "Sum"
        period     = "300"
        dimensions = {}
      })

      relative_time_range {
        from = 3600
        to   = 0
      }
    }

    data {
      ref_id         = "F"
      query_type     = ""
      datasource_uid = "__expr__"

      model = jsonencode({
        expression = "A"
        type       = "reduce"
        reducer    = "sum"
        refId      = "F"
        settings = {
          mode             = "replaceNN"
          replaceWithValue = 0
        }
      })

      relative_time_range {
        from = 0
        to   = 0
      }
    }

    data {
      ref_id         = "D"
      query_type     = ""
      datasource_uid = "__expr__"

      model = jsonencode({
        expression = "C"
        type       = "reduce"
        reducer    = "sum"
        refId      = "D"
        settings = {
          mode             = "replaceNN"
          replaceWithValue = 0
        }
      })

      relative_time_range {
        from = 0
        to   = 0
      }
    }

    # More than a tenth failed, compared without dividing so an empty hour cannot divide by zero.
    data {
      ref_id         = "E"
      query_type     = ""
      datasource_uid = "__expr__"

      model = jsonencode({
        expression = "10 * $F > $D && $D >= 10"
        type       = "math"
        refId      = "E"
      })

      relative_time_range {
        from = 0
        to   = 0
      }
    }

    # No pending period: the hour's sums are the smoothing, and a breach can age out of the hour
    # before a pending period ends. No calls is no data, which is OK.
    no_data_state  = "OK"
    exec_err_state = "OK"
    for            = "0m"

    annotations = {
      description      = "More than a tenth of the tool calls and address reads external agents made in the last hour failed on our side, out of at least ten."
      summary          = "External agents' calls are failing"
      runbook_url      = "${var.runbook_base_url}/docs/runbooks/mcp-calls-failing.md"
      __dashboardUid__ = local.heartbeat_daily_uid
      __panelId__      = local.heartbeat_panel_ids["mcp-calls-failing"]
    }
    labels = {
      severity  = "warning"
      service   = "backend"
      metric_id = "mcp-calls-failing"
    }
  }
}

resource "grafana_rule_group" "assistant" {
  provider         = grafana.amg
  name             = "Ask openJII"
  folder_uid       = grafana_folder.folder.uid
  interval_seconds = 300

  # Catalog entry 154. Metric filters count the backend's "Answer ended" lines, all of them and the
  # failed ones. Below ten answers, a few failures would page someone over what one researcher saw.
  rule {
    name      = "Ask openJII Answers Failing"
    condition = "E"

    data {
      ref_id         = "A"
      query_type     = ""
      datasource_uid = grafana_data_source.cloudwatch_source.uid

      model = jsonencode({
        refId      = "A"
        region     = var.aws_region
        namespace  = "OpenJII/Backend"
        metricName = "AssistantAnswersFailed"
        statistic  = "Sum"
        period     = "300"
        dimensions = {}
      })

      relative_time_range {
        from = 900
        to   = 0
      }
    }

    data {
      ref_id         = "C"
      query_type     = ""
      datasource_uid = grafana_data_source.cloudwatch_source.uid

      model = jsonencode({
        refId      = "C"
        region     = var.aws_region
        namespace  = "OpenJII/Backend"
        metricName = "AssistantAnswers"
        statistic  = "Sum"
        period     = "300"
        dimensions = {}
      })

      relative_time_range {
        from = 900
        to   = 0
      }
    }

    data {
      ref_id         = "F"
      query_type     = ""
      datasource_uid = "__expr__"

      model = jsonencode({
        expression = "A"
        type       = "reduce"
        reducer    = "sum"
        refId      = "F"
        settings = {
          mode             = "replaceNN"
          replaceWithValue = 0
        }
      })

      relative_time_range {
        from = 0
        to   = 0
      }
    }

    data {
      ref_id         = "D"
      query_type     = ""
      datasource_uid = "__expr__"

      model = jsonencode({
        expression = "C"
        type       = "reduce"
        reducer    = "sum"
        refId      = "D"
        settings = {
          mode             = "replaceNN"
          replaceWithValue = 0
        }
      })

      relative_time_range {
        from = 0
        to   = 0
      }
    }

    # More than a fifth failed, compared without dividing so a quiet quarter cannot divide by zero.
    data {
      ref_id         = "E"
      query_type     = ""
      datasource_uid = "__expr__"

      model = jsonencode({
        expression = "5 * $F > $D && $D >= 10"
        type       = "math"
        refId      = "E"
      })

      relative_time_range {
        from = 0
        to   = 0
      }
    }

    # No pending period: the 15 minutes are the smoothing, and a breach can age out of them before a
    # pending period ends. No answers is no data, which is OK.
    no_data_state  = "OK"
    exec_err_state = "OK"
    for            = "0m"

    annotations = {
      description      = "More than a fifth of the answers Ask openJII gave in the last 15 minutes failed, out of at least ten."
      summary          = "Ask openJII's answers are failing"
      runbook_url      = "${var.runbook_base_url}/docs/runbooks/assistant-answers-failing.md"
      __dashboardUid__ = local.heartbeat_daily_uid
      __panelId__      = local.heartbeat_panel_ids["assistant-answers-failing"]
    }
    labels = {
      severity  = "warning"
      service   = "backend"
      metric_id = "assistant-answers-failing"
    }
  }
}

resource "grafana_rule_group" "status_slack_health" {
  count = var.status_slack_function_name != "" ? 1 : 0

  provider         = grafana.amg
  name             = "Status Slack Health"
  folder_uid       = grafana_folder.folder.uid
  interval_seconds = 300

  rule {
    name      = "Status Slack Messages Dropped"
    condition = "C"

    data {
      ref_id         = "A"
      query_type     = ""
      datasource_uid = grafana_data_source.cloudwatch_source.uid

      model = jsonencode({
        refId      = "A"
        region     = var.aws_region
        namespace  = "AWS/Lambda"
        metricName = "AsyncEventsDropped"
        statistic  = "Sum"
        dimensions = {
          FunctionName = var.status_slack_function_name
        }
      })

      relative_time_range {
        from = 3600
        to   = 0
      }
    }

    data {
      ref_id         = "B"
      query_type     = ""
      datasource_uid = "__expr__"

      model = jsonencode({
        expression = "A"
        type       = "reduce"
        reducer    = "sum"
        refId      = "B"
        settings = {
          mode             = "replaceNN"
          replaceWithValue = 0
        }
      })

      relative_time_range {
        from = 0
        to   = 0
      }
    }

    data {
      ref_id         = "C"
      query_type     = ""
      datasource_uid = "__expr__"

      model = jsonencode({
        expression = "$B > 0"
        type       = "math"
        refId      = "C"
      })

      relative_time_range {
        from = 0
        to   = 0
      }
    }

    no_data_state  = "OK"
    exec_err_state = "OK"
    for            = "5m"

    annotations = {
      description      = "Lambda dropped an event for the status Slack function after its retries or its maximum event age, so a change on the public status page never reached the status channel."
      summary          = "Status events were dropped before reaching Slack"
      runbook_url      = "${var.runbook_base_url}/docs/runbooks/status-slack-errors.md"
      __dashboardUid__ = local.heartbeat_daily_uid
      __panelId__      = local.heartbeat_panel_ids["status-slack-errors"]
    }
    labels = {
      severity  = "warning"
      service   = "monitoring"
      metric_id = "status-slack-errors"
    }
  }
}

# A day's spend past its limit, one alert per service or pipeline. Each producer works out the
# limit and publishes yesterday as a share of it, the same figure the daily board and the Cost
# dashboard draw. Neither publishes a day before 06:00 UTC, when the billing data has most of it, so
# the range reaches back 36 hours to keep reading the day before until then. A reading that is
# still filling in can dip under a lasting step, which keep_firing_for rides out. Grafana labels a
# series only by the dimensions its query names, so the wildcards put each alert's service or
# pipeline in its labels and its message.
resource "grafana_rule_group" "spend" {
  provider         = grafana.amg
  name             = "Spend"
  folder_uid       = grafana_folder.folder.uid
  interval_seconds = 300

  rule {
    name      = "AWS Spend Past Its Limit"
    condition = "C"

    data {
      ref_id         = "A"
      query_type     = ""
      datasource_uid = grafana_data_source.cloudwatch_source.uid

      model = jsonencode({
        refId      = "A"
        region     = var.aws_region
        namespace  = "OpenJII/Cost"
        metricName = "DailyCostPercentOfLimit"
        statistic  = "Maximum"
        dimensions = {
          Environment = var.environment
          Category    = "*"
          Service     = "*"
        }
        matchExact = false
      })

      relative_time_range {
        from = 129600
        to   = 0
      }
    }
    data {
      ref_id         = "B"
      query_type     = ""
      datasource_uid = "__expr__"

      model = jsonencode({
        expression = "A"
        type       = "reduce"
        reducer    = "last"
        refId      = "B"
        settings = {
          mode = "dropNN"
        }
      })

      relative_time_range {
        from = 0
        to   = 0
      }
    }
    data {
      ref_id         = "C"
      query_type     = ""
      datasource_uid = "__expr__"

      model = jsonencode({
        expression = "$B > 100"
        type       = "math"
        refId      = "C"
      })

      relative_time_range {
        from = 0
        to   = 0
      }
    }
    no_data_state   = "OK"
    exec_err_state  = "OK"
    for             = "5m"
    keep_firing_for = "6h"

    annotations = {
      description      = "{{ $labels.Service }} cost {{ humanize $values.B.Value }}% of its limit yesterday: more than twice its usual day and at least $10 above it. It stops once the new level has become its usual."
      summary          = "AWS spend past its limit: {{ $labels.Service }}"
      runbook_url      = "${var.runbook_base_url}/docs/runbooks/aws-spend-limit.md"
      __dashboardUid__ = local.heartbeat_daily_uid
      __panelId__      = local.heartbeat_panel_ids["aws-spend-limit"]
    }
    labels = {
      severity  = "warning"
      service   = "cost"
      metric_id = "aws-spend-limit"
    }
  }
  rule {
    name      = "Databricks Spend Past Its Limit"
    condition = "C"

    data {
      ref_id         = "A"
      query_type     = ""
      datasource_uid = grafana_data_source.cloudwatch_source.uid

      model = jsonencode({
        refId      = "A"
        region     = var.aws_region
        namespace  = "OpenJII/Usage"
        metricName = "DatabricksDailyCostPercentOfLimit"
        statistic  = "Maximum"
        dimensions = {
          Environment = var.environment
          Component   = "*"
        }
        matchExact = false
      })

      relative_time_range {
        from = 129600
        to   = 0
      }
    }
    data {
      ref_id         = "B"
      query_type     = ""
      datasource_uid = "__expr__"

      model = jsonencode({
        expression = "A"
        type       = "reduce"
        reducer    = "last"
        refId      = "B"
        settings = {
          mode = "dropNN"
        }
      })

      relative_time_range {
        from = 0
        to   = 0
      }
    }
    data {
      ref_id         = "C"
      query_type     = ""
      datasource_uid = "__expr__"

      model = jsonencode({
        expression = "$B > 100"
        type       = "math"
        refId      = "C"
      })

      relative_time_range {
        from = 0
        to   = 0
      }
    }
    no_data_state   = "OK"
    exec_err_state  = "OK"
    for             = "5m"
    keep_firing_for = "6h"

    annotations = {
      description      = "{{ $labels.Component }} cost {{ humanize $values.B.Value }}% of its limit yesterday: more than twice its usual day and at least $10 above it. It stops once the new level has become its usual."
      summary          = "Databricks spend past its limit: {{ $labels.Component }}"
      runbook_url      = "${var.runbook_base_url}/docs/runbooks/databricks-spend-limit.md"
      __dashboardUid__ = local.heartbeat_daily_uid
      __panelId__      = local.heartbeat_panel_ids["databricks-spend-limit"]
    }
    labels = {
      severity  = "warning"
      service   = "cost"
      metric_id = "databricks-spend-limit"
    }
  }
}

# The lakehouse export's dead-man. It watches a Databricks job rather than a Lambda, so
# it is not tied to a function name that could be empty.
resource "grafana_rule_group" "collector_liveness" {
  provider         = grafana.amg
  name             = "Collector Liveness"
  folder_uid       = grafana_folder.folder.uid
  interval_seconds = 300

  # Catalog entry 10. The lakehouse export publishes this on every scheduler cycle for
  # no reason other than so its absence can alarm. It is the only signal that tells you
  # the collector died rather than that the platform went quiet.
  rule {
    name      = "Heartbeat Collector Dead-Man"
    condition = "C"

    data {
      ref_id         = "A"
      query_type     = ""
      datasource_uid = grafana_data_source.cloudwatch_source.uid

      model = jsonencode({
        refId      = "A"
        region     = var.aws_region
        namespace  = "OpenJII/Data"
        metricName = "CollectorHeartbeat"
        statistic  = "Maximum"
        dimensions = {
          Environment = var.environment
        }
      })

      relative_time_range {
        from = local.heartbeat_dead_man_window_minutes * 60
        to   = 0
      }
    }

    data {
      ref_id         = "B"
      query_type     = ""
      datasource_uid = "__expr__"

      model = jsonencode({
        expression = "A"
        type       = "reduce"
        reducer    = "count"
        refId      = "B"
        settings = {
          mode             = "replaceNN"
          replaceWithValue = 0
        }
      })

      relative_time_range {
        from = 0
        to   = 0
      }
    }

    data {
      ref_id         = "C"
      query_type     = ""
      datasource_uid = "__expr__"

      model = jsonencode({
        expression = "$B < 1"
        type       = "math"
        refId      = "C"
      })

      relative_time_range {
        from = 0
        to   = 0
      }
    }

    no_data_state  = "Alerting"
    exec_err_state = "Alerting"
    for            = "15m"

    annotations = {
      description      = "The lakehouse heartbeat export has stopped publishing. Every lakehouse tile on the daily report is now absent rather than healthy."
      summary          = "Heartbeat collector stopped reporting"
      runbook_url      = "${var.runbook_base_url}/docs/runbooks/dlt-heartbeat.md"
      __dashboardUid__ = local.heartbeat_daily_uid
      __panelId__      = local.heartbeat_panel_ids["dlt-heartbeat"]
    }
    labels = {
      metric_id = "dlt-heartbeat"
      severity  = "warning"
      service   = "monitoring"
    }
  }

  # Catalog entry 96. A collector that raised costs only its own series, which then read No
  # data. One failed run is usually transient, so this waits for two in a row.
  rule {
    name      = "Heartbeat Collector Failing"
    condition = "C"

    data {
      ref_id         = "A"
      query_type     = ""
      datasource_uid = grafana_data_source.cloudwatch_source.uid

      model = jsonencode({
        refId      = "A"
        region     = var.aws_region
        namespace  = "OpenJII/Data"
        metricName = "CollectorFailures"
        statistic  = "Maximum"
        dimensions = {
          Environment = var.environment
        }
      })

      relative_time_range {
        from = 4500
        to   = 0
      }
    }
    data {
      ref_id         = "B"
      query_type     = ""
      datasource_uid = "__expr__"

      model = jsonencode({
        expression = "A"
        type       = "reduce"
        reducer    = "last"
        refId      = "B"
        settings = {
          mode = "dropNN"
        }
      })

      relative_time_range {
        from = 0
        to   = 0
      }
    }
    data {
      ref_id         = "C"
      query_type     = ""
      datasource_uid = "__expr__"

      model = jsonencode({
        expression = "$B > 0"
        type       = "math"
        refId      = "C"
      })

      relative_time_range {
        from = 0
        to   = 0
      }
    }
    no_data_state  = "OK"
    exec_err_state = "OK"
    for            = "40m"

    annotations = {
      description      = "At least one heartbeat collector has failed on two runs in a row, so its series on the daily report read No data rather than healthy."
      summary          = "Heartbeat collectors failing"
      runbook_url      = "${var.runbook_base_url}/docs/runbooks/collector-failures.md"
      __dashboardUid__ = local.heartbeat_daily_uid
      __panelId__      = local.heartbeat_panel_ids["collector-failures"]
    }
    labels = {
      severity  = "warning"
      service   = "monitoring"
      metric_id = "collector-failures"
    }
  }
}

# Lakehouse Freshness
#
# Whether what the lakehouse serves is current: the public metrics tables, the experiment
# tables, the macro results, and the pipeline drivers that keep them so. Value-based rather
# than absence-based, so it needs no gate: dlt-heartbeat is what notices the producer
# stopping altogether.
resource "grafana_rule_group" "lakehouse_freshness" {
  provider         = grafana.amg
  name             = "Lakehouse Freshness"
  folder_uid       = grafana_folder.folder.uid
  interval_seconds = 300

  # Catalog entry 41. The scheduler runs hourly and an update takes minutes, so past 90
  # minutes the last update did not land.
  rule {
    name      = "Metrics Tables Stale"
    condition = "C"

    data {
      ref_id         = "A"
      query_type     = ""
      datasource_uid = grafana_data_source.cloudwatch_source.uid

      model = jsonencode({
        refId      = "A"
        region     = var.aws_region
        namespace  = "OpenJII/Data"
        metricName = "MetricsPipelineAgeMinutes"
        statistic  = "Maximum"
        dimensions = {
          Environment = var.environment
        }
      })

      relative_time_range {
        from = 3600
        to   = 0
      }
    }

    data {
      ref_id         = "B"
      query_type     = ""
      datasource_uid = "__expr__"

      model = jsonencode({
        expression = "A"
        type       = "reduce"
        reducer    = "last"
        refId      = "B"
        settings = {
          mode = "dropNN"
        }
      })

      relative_time_range {
        from = 0
        to   = 0
      }
    }

    data {
      ref_id         = "C"
      query_type     = ""
      datasource_uid = "__expr__"

      model = jsonencode({
        expression = "$B > 90"
        type       = "math"
        refId      = "C"
      })

      relative_time_range {
        from = 0
        to   = 0
      }
    }

    no_data_state  = "OK"
    exec_err_state = "OK"
    for            = "15m"

    annotations = {
      description      = "The public metrics tables have not been recomputed for over 90 minutes, so every number on the public page is at least that stale."
      summary          = "Metrics tables are stale"
      runbook_url      = "${var.runbook_base_url}/docs/runbooks/metrics-mv-freshness.md"
      __dashboardUid__ = local.heartbeat_daily_uid
      __panelId__      = local.heartbeat_panel_ids["metrics-mv-freshness"]
    }
    labels = {
      metric_id = "metrics-mv-freshness"
      severity  = "warning"
      service   = "lakehouse"
    }
  }

  # Catalog entry 88. Rows that need macros and have had no result for 15 minutes. A failed
  # macro still writes a result row, so anything above zero for an hour is results not being
  # produced: the macro pipeline stopped, or the sandboxes are not answering.
  rule {
    name      = "Macro Backlog"
    condition = "C"

    data {
      ref_id         = "A"
      query_type     = ""
      datasource_uid = grafana_data_source.cloudwatch_source.uid

      model = jsonencode({
        refId      = "A"
        region     = var.aws_region
        namespace  = "OpenJII/Data"
        metricName = "MacroBacklogRows"
        statistic  = "Maximum"
        dimensions = {
          Environment = var.environment
        }
      })

      relative_time_range {
        from = 4500
        to   = 0
      }
    }
    data {
      ref_id         = "B"
      query_type     = ""
      datasource_uid = "__expr__"

      model = jsonencode({
        expression = "A"
        type       = "reduce"
        reducer    = "last"
        refId      = "B"
        settings = {
          mode = "dropNN"
        }
      })

      relative_time_range {
        from = 0
        to   = 0
      }
    }
    data {
      ref_id         = "C"
      query_type     = ""
      datasource_uid = "__expr__"

      model = jsonencode({
        expression = "$B > 0"
        type       = "math"
        refId      = "C"
      })

      relative_time_range {
        from = 0
        to   = 0
      }
    }
    no_data_state  = "OK"
    exec_err_state = "OK"
    for            = "60m"

    annotations = {
      description      = "Rows that need macros have waited over an hour without any result, so researchers see measurements without their computed values."
      summary          = "Macro results are not being produced"
      runbook_url      = "${var.runbook_base_url}/docs/runbooks/macro-backlog.md"
      __dashboardUid__ = local.heartbeat_daily_uid
      __panelId__      = local.heartbeat_panel_ids["macro-backlog"]
    }
    labels = {
      severity  = "warning"
      service   = "lakehouse"
      metric_id = "macro-backlog"
    }
  }

  # Catalog entry 100. Counted per closed half hour and stamped at its start, like entry 86, so
  # two failing half hours in a row are needed: one can be a single rejected batch.
  rule {
    name      = "Macro Platform Failures"
    condition = "C"

    data {
      ref_id         = "A"
      query_type     = ""
      datasource_uid = grafana_data_source.cloudwatch_source.uid

      model = jsonencode({
        refId      = "A"
        region     = var.aws_region
        namespace  = "OpenJII/Data"
        metricName = "MacroFailedRows"
        statistic  = "Sum"
        dimensions = {
          Environment = var.environment
          Cause       = "platform"
        }
      })

      relative_time_range {
        from = 4500
        to   = 0
      }
    }
    data {
      ref_id         = "B"
      query_type     = ""
      datasource_uid = "__expr__"

      model = jsonencode({
        expression = "A"
        type       = "reduce"
        reducer    = "last"
        refId      = "B"
        settings = {
          mode = "dropNN"
        }
      })

      relative_time_range {
        from = 0
        to   = 0
      }
    }
    data {
      ref_id         = "C"
      query_type     = ""
      datasource_uid = "__expr__"

      model = jsonencode({
        expression = "$B > 0"
        type       = "math"
        refId      = "C"
      })

      relative_time_range {
        from = 0
        to   = 0
      }
    }
    no_data_state  = "OK"
    exec_err_state = "OK"
    for            = "45m"

    annotations = {
      description      = "Macro results are being written with errors from the pipeline, the backend or the sandbox rather than from the macros, so researchers see measurements without their computed values."
      summary          = "Macros are failing for platform reasons"
      runbook_url      = "${var.runbook_base_url}/docs/runbooks/macro-failures.md"
      __dashboardUid__ = local.heartbeat_daily_uid
      __panelId__      = local.heartbeat_panel_ids["macro-platform-failures"]
    }
    labels = {
      severity  = "warning"
      service   = "lakehouse"
      metric_id = "macro-platform-failures"
    }
  }

  # Catalog entry 86. The collector publishes one p95 per closed half hour, stamped at its
  # start, so the newest point is up to an hour old. It takes two slow half hours in a row:
  # one on its own is not yet a pipeline falling behind.
  rule {
    name      = "Experiment Latency"
    condition = "C"

    data {
      ref_id         = "A"
      query_type     = ""
      datasource_uid = grafana_data_source.cloudwatch_source.uid

      model = jsonencode({
        refId      = "A"
        region     = var.aws_region
        namespace  = "OpenJII/Data"
        metricName = "ExperimentLatencyP95Seconds"
        statistic  = "Maximum"
        dimensions = {
          Environment = var.environment
        }
      })

      relative_time_range {
        from = 4500
        to   = 0
      }
    }
    data {
      ref_id         = "B"
      query_type     = ""
      datasource_uid = "__expr__"

      model = jsonencode({
        expression = "A"
        type       = "reduce"
        reducer    = "last"
        refId      = "B"
        settings = {
          mode = "dropNN"
        }
      })

      relative_time_range {
        from = 0
        to   = 0
      }
    }
    data {
      ref_id         = "C"
      query_type     = ""
      datasource_uid = "__expr__"

      model = jsonencode({
        expression = "$B > ${var.experiment_latency_threshold_seconds}"
        type       = "math"
        refId      = "C"
      })

      relative_time_range {
        from = 0
        to   = 0
      }
    }
    no_data_state  = "OK"
    exec_err_state = "OK"
    for            = "45m"

    annotations = {
      description      = "New measurements take longer than the environment's tolerance to reach the experiment tables, so researchers see their data late. The centrum pipeline is falling behind."
      summary          = "Experiment tables are slow to update"
      runbook_url      = "${var.runbook_base_url}/docs/runbooks/experiment-latency.md"
      __dashboardUid__ = local.heartbeat_daily_uid
      __panelId__      = local.heartbeat_panel_ids["experiment-latency"]
    }
    labels = {
      severity  = "warning"
      service   = "lakehouse"
      metric_id = "experiment-latency"
    }
  }

  # Catalog entry 87. Shaped like entry 86: two slow half hours in a row, so one spot reclaim
  # of the macro pipeline's worker, which pauses results for about ten minutes, does not page.
  rule {
    name      = "Macro Latency"
    condition = "C"

    data {
      ref_id         = "A"
      query_type     = ""
      datasource_uid = grafana_data_source.cloudwatch_source.uid

      model = jsonencode({
        refId      = "A"
        region     = var.aws_region
        namespace  = "OpenJII/Data"
        metricName = "MacroLatencyP95Seconds"
        statistic  = "Maximum"
        dimensions = {
          Environment = var.environment
        }
      })

      relative_time_range {
        from = 4500
        to   = 0
      }
    }
    data {
      ref_id         = "B"
      query_type     = ""
      datasource_uid = "__expr__"

      model = jsonencode({
        expression = "A"
        type       = "reduce"
        reducer    = "last"
        refId      = "B"
        settings = {
          mode = "dropNN"
        }
      })

      relative_time_range {
        from = 0
        to   = 0
      }
    }
    data {
      ref_id         = "C"
      query_type     = ""
      datasource_uid = "__expr__"

      model = jsonencode({
        expression = "$B > ${var.macro_latency_threshold_seconds}"
        type       = "math"
        refId      = "C"
      })

      relative_time_range {
        from = 0
        to   = 0
      }
    }
    no_data_state  = "OK"
    exec_err_state = "OK"
    for            = "45m"

    annotations = {
      description      = "Macro results take longer than the environment's tolerance to follow their measurements, so researchers wait for derived values. The macro pipeline or the backend that runs macros is falling behind."
      summary          = "Macro results are slow to arrive"
      runbook_url      = "${var.runbook_base_url}/docs/runbooks/macro-latency.md"
      __dashboardUid__ = local.heartbeat_daily_uid
      __panelId__      = local.heartbeat_panel_ids["macro-latency"]
    }
    labels = {
      severity  = "warning"
      service   = "lakehouse"
      metric_id = "macro-latency"
    }
  }

  # Catalog entry 97. Published per pipeline. The pipeline is named with a wildcard so each
  # driver's series alerts under its own label; with only the environment named, both
  # pipelines' alerts carried the same labels and could not say which driver it was. A point
  # is a full collection in the last hour; a driver without one is under no pressure.
  rule {
    name      = "Pipeline Driver Memory"
    condition = "C"

    data {
      ref_id         = "A"
      query_type     = ""
      datasource_uid = grafana_data_source.cloudwatch_source.uid

      model = jsonencode({
        refId      = "A"
        region     = var.aws_region
        namespace  = "OpenJII/Data"
        metricName = "DriverOldGenAfterFullGcPercent"
        statistic  = "Maximum"
        dimensions = {
          Environment = var.environment
          Pipeline    = "*"
        }
        matchExact = false
      })

      relative_time_range {
        from = 3600
        to   = 0
      }
    }
    data {
      ref_id         = "B"
      query_type     = ""
      datasource_uid = "__expr__"

      model = jsonencode({
        expression = "A"
        type       = "reduce"
        reducer    = "last"
        refId      = "B"
        settings = {
          mode = "dropNN"
        }
      })

      relative_time_range {
        from = 0
        to   = 0
      }
    }
    data {
      ref_id         = "C"
      query_type     = ""
      datasource_uid = "__expr__"

      model = jsonencode({
        expression = "$B > 80"
        type       = "math"
        refId      = "C"
      })

      relative_time_range {
        from = 0
        to   = 0
      }
    }
    no_data_state  = "OK"
    exec_err_state = "OK"
    for            = "60m"

    annotations = {
      description      = "A pipeline driver's old generation is still over 80% full after a full collection. At 100% the driver collects continuously and every flow in the pipeline stalls."
      summary          = "Pipeline driver is running out of memory"
      runbook_url      = "${var.runbook_base_url}/docs/runbooks/driver-heap.md"
      __dashboardUid__ = local.heartbeat_daily_uid
      __panelId__      = local.heartbeat_panel_ids["driver-heap"]
    }
    labels = {
      severity  = "warning"
      service   = "lakehouse"
      metric_id = "driver-heap"
    }
  }

  # Catalog entry 150. Published per pipeline and flow, once per hour the driver logged, and an
  # hour reaches the volume about an hour after it closes, so the window reaches back five hours.
  # One reading over 30 seconds fires it. From 3 to 17 November 2026 no prod flow's hourly p95
  # passed 22 seconds, and a load test on dev's single worker held raw_data at 20 with 300
  # messages a second, about sixty times prod's busiest hour.
  rule {
    name      = "Pipeline Flow Batches Slow"
    condition = "C"

    data {
      ref_id         = "A"
      query_type     = ""
      datasource_uid = grafana_data_source.cloudwatch_source.uid

      model = jsonencode({
        refId      = "A"
        region     = var.aws_region
        namespace  = "OpenJII/Data"
        metricName = "FlowBatchP95Seconds"
        statistic  = "Maximum"
        # Named with a wildcard so each series keeps its own label; left out, every alert carries
        # only the environment and cannot say which pipeline or flow it is.
        dimensions = {
          Environment = var.environment
          Flow        = "*"
          Pipeline    = "*"
        }
        matchExact = false
      })

      relative_time_range {
        from = 18000
        to   = 0
      }
    }
    data {
      ref_id         = "B"
      query_type     = ""
      datasource_uid = "__expr__"

      model = jsonencode({
        expression = "A"
        type       = "reduce"
        reducer    = "last"
        refId      = "B"
        settings = {
          mode = "dropNN"
        }
      })

      relative_time_range {
        from = 0
        to   = 0
      }
    }
    data {
      ref_id         = "C"
      query_type     = ""
      datasource_uid = "__expr__"

      model = jsonencode({
        expression = "$B > 30"
        type       = "math"
        refId      = "C"
      })

      relative_time_range {
        from = 0
        to   = 0
      }
    }
    no_data_state  = "OK"
    exec_err_state = "OK"
    for            = "0m"

    annotations = {
      description      = "The slowest twentieth of a flow's batches took over 30 seconds in an hour. Its batches run back to back, so a measurement waits up to about two of them, and the wait grows with every batch that takes longer."
      summary          = "A pipeline flow is falling behind"
      runbook_url      = "${var.runbook_base_url}/docs/runbooks/flow-batch-p95.md"
      __dashboardUid__ = local.heartbeat_daily_uid
      __panelId__      = local.heartbeat_panel_ids["flow-batch-p95"]
    }
    labels = {
      severity  = "warning"
      service   = "lakehouse"
      metric_id = "flow-batch-p95"
    }
  }

  # Catalog entry 128. A planned restart counts one, and one hour with more than two fires it, as
  # entry 129's rule does, so a restart and a retry stay quiet. The window matches entry 150's.
  rule {
    name      = "Pipeline Flow Restarting"
    condition = "C"

    data {
      ref_id         = "A"
      query_type     = ""
      datasource_uid = grafana_data_source.cloudwatch_source.uid

      model = jsonencode({
        refId      = "A"
        region     = var.aws_region
        namespace  = "OpenJII/Data"
        metricName = "FlowRestarts"
        statistic  = "Maximum"
        # Named with a wildcard, as in entry 127's rule, so each flow alerts under its own label.
        dimensions = {
          Environment = var.environment
          Flow        = "*"
          Pipeline    = "*"
        }
        matchExact = false
      })

      relative_time_range {
        from = 18000
        to   = 0
      }
    }
    data {
      ref_id         = "B"
      query_type     = ""
      datasource_uid = "__expr__"

      model = jsonencode({
        expression = "A"
        type       = "reduce"
        reducer    = "last"
        refId      = "B"
        settings = {
          mode = "dropNN"
        }
      })

      relative_time_range {
        from = 0
        to   = 0
      }
    }
    data {
      ref_id         = "C"
      query_type     = ""
      datasource_uid = "__expr__"

      model = jsonencode({
        expression = "$B > 2"
        type       = "math"
        refId      = "C"
      })

      relative_time_range {
        from = 0
        to   = 0
      }
    }
    no_data_state  = "OK"
    exec_err_state = "OK"
    for            = "0m"

    annotations = {
      description      = "A flow that streamed measurements wait on started more than two runs in an hour, so it is failing and being retried, or its pipeline keeps restarting."
      summary          = "A pipeline flow keeps restarting"
      runbook_url      = "${var.runbook_base_url}/docs/runbooks/flow-restarts.md"
      __dashboardUid__ = local.heartbeat_daily_uid
      __panelId__      = local.heartbeat_panel_ids["flow-restarts"]
    }
    labels = {
      severity  = "warning"
      service   = "lakehouse"
      metric_id = "flow-restarts"
    }
  }

  # Catalog entry 129. Stamped at the start of the last closed hour and published within half an
  # hour of its close, so the latest reading is up to two and a half hours old, which three hours
  # back holds. One hour with more than two clusters fires it, as entry 128's restarts do.
  rule {
    name      = "Pipeline Restarting"
    condition = "C"

    data {
      ref_id         = "A"
      query_type     = ""
      datasource_uid = grafana_data_source.cloudwatch_source.uid

      model = jsonencode({
        refId      = "A"
        region     = var.aws_region
        namespace  = "OpenJII/Data"
        metricName = "PipelineClusterStarts"
        statistic  = "Maximum"
        # Named with a wildcard, as in entry 127's rule, so each pipeline alerts under its own label.
        dimensions = {
          Environment = var.environment
          Pipeline    = "*"
        }
        matchExact = false
      })

      relative_time_range {
        from = 10800
        to   = 0
      }
    }
    data {
      ref_id         = "B"
      query_type     = ""
      datasource_uid = "__expr__"

      model = jsonencode({
        expression = "A"
        type       = "reduce"
        reducer    = "last"
        refId      = "B"
        settings = {
          mode = "dropNN"
        }
      })

      relative_time_range {
        from = 0
        to   = 0
      }
    }
    data {
      ref_id         = "C"
      query_type     = ""
      datasource_uid = "__expr__"

      model = jsonencode({
        expression = "$B > 2"
        type       = "math"
        refId      = "C"
      })

      relative_time_range {
        from = 0
        to   = 0
      }
    }
    no_data_state  = "OK"
    exec_err_state = "OK"
    for            = "0m"

    annotations = {
      description      = "A pipeline started more than two clusters in an hour. A planned change starts one or two, so more usually means its updates keep failing and starting again."
      summary          = "A pipeline keeps restarting"
      runbook_url      = "${var.runbook_base_url}/docs/runbooks/pipeline-cluster-starts.md"
      __dashboardUid__ = local.heartbeat_daily_uid
      __panelId__      = local.heartbeat_panel_ids["pipeline-cluster-starts"]
    }
    labels = {
      severity  = "warning"
      service   = "lakehouse"
      metric_id = "pipeline-cluster-starts"
    }
  }
}

# With the pipelines stopped, what devices send waits in the stream and nothing reaches the tables,
# and a start works through what waited. These rules fire on exactly that.
locals {
  pipelines_off_metric_ids = [
    "ingest-lag",
    "ingest-idle",
    "ingest-healthcheck-age",
    "store-feed-latency",
    "experiment-latency",
    "macro-latency",
    "macro-backlog",
  ]

  # The heartbeat export and the metrics refresh run every day but only by day, so at night these
  # read their silence.
  heartbeat_off_metric_ids = [
    "dlt-heartbeat",
    "metrics-mv-freshness",
  ]
}

resource "grafana_mute_timing" "pipelines_off" {
  count    = var.pipeline_quiet_hours != null ? 1 : 0
  provider = grafana.amg

  name = "Pipelines off"

  intervals {
    weekdays = ["saturday", "sunday"]
    location = var.pipeline_quiet_hours.timezone
  }

  intervals {
    weekdays = ["monday:friday"]
    location = var.pipeline_quiet_hours.timezone

    times {
      start = "00:00"
      end   = format("%02d:00", var.pipeline_quiet_hours.until_hour)
    }

    times {
      start = format("%02d:00", var.pipeline_quiet_hours.from_hour)
      end   = "24:00"
    }
  }
}

resource "grafana_mute_timing" "heartbeat_off" {
  count    = var.heartbeat_quiet_hours != null ? 1 : 0
  provider = grafana.amg

  name = "Heartbeat off"

  intervals {
    location = var.heartbeat_quiet_hours.timezone

    times {
      start = "00:00"
      end   = format("%02d:00", var.heartbeat_quiet_hours.until_hour)
    }

    times {
      start = format("%02d:00", var.heartbeat_quiet_hours.from_hour)
      end   = "24:00"
    }
  }
}

resource "grafana_notification_policy" "policy" {
  provider = grafana.amg

  group_by        = ["alertname", "service"]
  contact_point   = grafana_contact_point.slack.name
  group_wait      = "30s"
  group_interval  = "5m"
  repeat_interval = "12h"

  dynamic "policy" {
    for_each = grafana_mute_timing.heartbeat_off
    iterator = night

    content {
      matcher {
        label = "metric_id"
        match = "=~"
        value = join("|", local.heartbeat_off_metric_ids)
      }
      contact_point = grafana_contact_point.slack.name
      mute_timings  = [night.value.name]
    }
  }

  dynamic "policy" {
    for_each = grafana_mute_timing.pipelines_off
    iterator = quiet

    content {
      matcher {
        label = "metric_id"
        match = "=~"
        value = join("|", local.pipelines_off_metric_ids)
      }
      contact_point = grafana_contact_point.slack.name
      mute_timings  = [quiet.value.name]

      # An alert stops at the first policy that takes it, so a critical one among these keeps the
      # critical policy's settings here.
      policy {
        matcher {
          label = "severity"
          match = "="
          value = "critical"
        }
        group_by        = ["alertname"]
        contact_point   = grafana_contact_point.slack.name
        repeat_interval = "30m"
        mute_timings    = [quiet.value.name]
      }
    }
  }

  # A spend step fires for about a week, until it has become the usual day, so it posts when it
  # fires and when it clears, with one reminder after five days: Grafana repeats at most that far
  # apart, the notification log's default retention. Written as Grafana stores it, so the plan
  # stays quiet.
  policy {
    matcher {
      label = "metric_id"
      match = "=~"
      value = "aws-spend-limit|databricks-spend-limit"
    }
    contact_point   = grafana_contact_point.slack.name
    repeat_interval = "5d"
  }

  policy {
    matcher {
      label = "severity"
      match = "="
      value = "critical"
    }
    group_by        = ["alertname"]
    contact_point   = grafana_contact_point.slack.name
    repeat_interval = "30m"
  }

  policy {
    matcher {
      label = "category"
      match = "="
      value = "dora"
    }
    group_by        = ["alertname"]
    contact_point   = grafana_contact_point.slack.name
    repeat_interval = "1d"
  }
}
