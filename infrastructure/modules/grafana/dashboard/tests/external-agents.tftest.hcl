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

run "alerts_when_a_tenth_of_an_hours_calls_fail" {
  command = plan

  providers = {
    aws         = aws
    grafana.amg = grafana.amg
  }

  assert {
    condition     = one(grafana_rule_group.external_agents.rule).condition == "E"
    error_message = "The rule must fire on expression E."
  }

  # E is read back as "N * $F > $D && $D >= M" and evaluated on failed (F) and all (D) calls.
  # The rollover pair is one hour seen five minutes apart: the breach fires on the first evaluation
  # and resolves once a failure ages out of the hour.
  assert {
    condition = alltrue(flatten([
      for data in one(grafana_rule_group.external_agents.rule).data : [
        for m in [regex("^(\\d+) \\* \\$F > \\$D && \\$D >= (\\d+)$", jsondecode(data.model).expression)] : [
          for c in [
            { failed = 0, total = 0, fires = false },
            { failed = 1, total = 10, fires = false },
            { failed = 2, total = 10, fires = true },
            { failed = 2, total = 9, fires = false },
            { failed = 2, total = 19, fires = true },
            { failed = 1, total = 18, fires = false },
          ] : (tonumber(m[0]) * c.failed > c.total && c.total >= tonumber(m[1])) == c.fires
        ]
      ]
      if data.ref_id == "E"
    ]))
    error_message = "The rule must fire on more than a tenth failed, out of at least ten calls."
  }

  assert {
    condition     = one(grafana_rule_group.external_agents.rule).for == "0m"
    error_message = "The rule must fire on the first evaluation that sees the breach, before it can age out of the hour."
  }

  assert {
    condition = join(",", sort([
      for data in one(grafana_rule_group.external_agents.rule).data :
      "${data.ref_id}:${jsondecode(data.model).expression}:${jsondecode(data.model).reducer}"
      if data.ref_id == "F" || data.ref_id == "D"
    ])) == "D:C:sum,F:A:sum"
    error_message = "F and D must sum the hour of failed and all calls."
  }

  assert {
    condition = alltrue([
      for rule in grafana_rule_group.external_agents.rule :
      rule.no_data_state == "OK" && rule.exec_err_state == "OK"
    ])
    error_message = "An hour with no calls must stay OK."
  }

  assert {
    condition = join(",", sort([
      for data in one(grafana_rule_group.external_agents.rule).data :
      "${data.ref_id}:${jsondecode(data.model).metricName}:${data.relative_time_range[0].from}"
      if data.ref_id == "A" || data.ref_id == "C"
    ])) == "A:McpCallsFailed:3600,C:McpCalls:3600"
    error_message = "The rule must read the failed and all calls over the last hour."
  }
}

run "charts_calls_and_reads_by_agent_tool_and_address_on_the_platform_dashboard" {
  command = plan

  providers = {
    aws         = aws
    grafana.amg = grafana.amg
  }

  assert {
    condition = [
      for panel in jsondecode(grafana_dashboard.flow["platform"].config_json).panels :
      panel.collapsed if panel.id == 970
    ] == [true]
    error_message = "The External agents row must start collapsed, so its queries run only when opened."
  }

  assert {
    condition = {
      for row in jsondecode(grafana_dashboard.flow["platform"].config_json).panels :
      row.id => { for panel in row.panels : panel.id => panel.targets[0].expression }
      if row.id == 970
      } == {
      970 = {
        971 = "filter msg = \"MCP call\" | stats count() as calls by bin(1h), clientId"
        972 = "filter msg = \"MCP call\" | fields coalesce(tool, concat(\"openjii://\", resource)) as target | stats count() as calls by bin(1h), target"
        973 = "filter msg = \"MCP call\" | stats count() as calls by bin(1h), outcome"
        974 = "filter msg = \"MCP call\" | fields coalesce(tool, concat(\"openjii://\", resource)) as target, coalesce(operation, \"-\") as operationName | stats count() as calls by clientId, target, operationName, outcome | sort calls desc | limit 200"
      }
    }
    error_message = "The External agents row must chart calls and reads by agent, tool or address, and outcome, and list them with their operation."
  }

  assert {
    condition = alltrue(flatten([
      for row in jsondecode(grafana_dashboard.flow["platform"].config_json).panels : [
        for panel in row.panels : panel.targets[0].logGroups[0].name == "/aws/ecs/backend-service-test"
      ]
      if row.id == 970
    ]))
    error_message = "The agent panels must read the backend's log group."
  }

  assert {
    condition = alltrue([
      for row in jsondecode(grafana_dashboard.flow["platform"].config_json).panels : alltrue([
        for panel in row.panels : strcontains(panel.title, "top 200") if panel.id == 974
      ])
      if row.id == 970
    ])
    error_message = "The table must say it shows only the 200 largest groups."
  }

  assert {
    condition = length(distinct([
      for panel in jsondecode(grafana_dashboard.flow["platform"].config_json).panels : panel.id
    ])) == length(jsondecode(grafana_dashboard.flow["platform"].config_json).panels)
    error_message = "Every panel on the Platform dashboard needs its own id."
  }
}
