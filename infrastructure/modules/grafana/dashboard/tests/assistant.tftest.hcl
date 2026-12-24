mock_provider "aws" {
  mock_data "aws_caller_identity" {
    defaults = { account_id = "123456789012" }
  }
}

mock_provider "grafana" {
  alias = "amg"
}

variables {
  aws_region                     = "eu-central-1"
  environment                    = "test"
  server_function_name           = "web-server"
  load_balancer_arn              = "arn:aws:elasticloadbalancing:eu-central-1:123456789012:loadbalancer/app/backend/0123456789abcdef"
  target_group_arn               = "arn:aws:elasticloadbalancing:eu-central-1:123456789012:targetgroup/backend/0123456789abcdef"
  ecs_cluster_name               = "backend-cluster"
  ecs_service_name               = "backend-service"
  cloudfront_distribution_id     = "E000000000000"
  slack_webhook_url              = "https://hooks.slack.com/services/test"
  kinesis_shard_count            = 1
  storage_buckets                = {}
  payload_samples_log_group_name = "/aws/iot/payload-samples-test"
  posthog_project_id             = "1"
  db_cluster_identifier          = "database"
  kinesis_stream_name            = "ingest"
  ecs_log_group_name             = "/aws/ecs/backend-service-test"
}

run "alerts_when_a_fifth_of_fifteen_minutes_answers_fail" {
  command = plan

  providers = {
    aws         = aws
    grafana.amg = grafana.amg
  }

  assert {
    condition = alltrue([
      for rule in grafana_rule_group.assistant.rule :
      rule.condition == "E" && rule.for == "0m" && rule.no_data_state == "OK" && rule.exec_err_state == "OK"
    ])
    error_message = "The rule must fire on E at once, and stay OK while there are no answers."
  }

  # E is read back as "N * $F > $D && $D >= M" and evaluated on failed (F) and all (D) answers.
  assert {
    condition = [
      for data in one(grafana_rule_group.assistant.rule).data : [
        for m in [regex("^(\\d+) \\* \\$F > \\$D && \\$D >= (\\d+)$", jsondecode(data.model).expression)] : [
          for c in [
            { failed = 0, total = 0, fires = false },
            { failed = 9, total = 9, fires = false },
            { failed = 2, total = 10, fires = false },
            { failed = 3, total = 10, fires = true },
            { failed = 3, total = 14, fires = true },
            { failed = 3, total = 15, fires = false },
            { failed = 20, total = 100, fires = false },
            { failed = 21, total = 100, fires = true },
          ] : (tonumber(m[0]) * c.failed > c.total && c.total >= tonumber(m[1])) == c.fires
        ]
      ]
      if data.ref_id == "E"
    ] == [[[true, true, true, true, true, true, true, true]]]
    error_message = "The rule must fire on more than a fifth failed, out of at least ten answers."
  }

  assert {
    condition = join(",", sort([
      for data in one(grafana_rule_group.assistant.rule).data :
      "${data.ref_id}:${jsondecode(data.model).expression}:${jsondecode(data.model).reducer}"
      if data.ref_id == "F" || data.ref_id == "D"
    ])) == "D:C:sum,F:A:sum"
    error_message = "F and D must sum the failed and all answers."
  }

  assert {
    condition = join(",", sort([
      for data in one(grafana_rule_group.assistant.rule).data :
      "${data.ref_id}:${jsondecode(data.model).metricName}:${data.relative_time_range[0].from}"
      if data.ref_id == "A" || data.ref_id == "C"
    ])) == "A:AssistantAnswersFailed:900,C:AssistantAnswers:900"
    error_message = "The rule must read the failed and all answers over the last 15 minutes."
  }
}

run "charts_how_answers_ended_on_the_platform_dashboard" {
  command = plan

  providers = {
    aws         = aws
    grafana.amg = grafana.amg
  }

  assert {
    condition = {
      for row in jsondecode(grafana_dashboard.flow["platform"].config_json).panels :
      row.id => {
        collapsed = row.collapsed
        queries   = [for panel in row.panels : panel.targets[0].expression]
        logs      = [for panel in row.panels : panel.targets[0].logGroups[0].name]
      }
      if row.id == 980
      } == {
      980 = {
        collapsed = true
        queries   = ["filter msg = \"Answer ended\" | fields coalesce(failureReason, state) as ending | stats count() as answers by bin(1h), ending"]
        logs      = ["/aws/ecs/backend-service-test"]
      }
    }
    error_message = "The Ask openJII row must start collapsed and chart answers by how they ended, from the backend's log group."
  }
}
