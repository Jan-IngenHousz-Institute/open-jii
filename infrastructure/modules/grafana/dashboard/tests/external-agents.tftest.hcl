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
    condition = alltrue([
      for rule in grafana_rule_group.external_agents.rule : rule.condition == "E" && length([
        for data in rule.data : data
        if data.ref_id == "E" && jsondecode(data.model).expression == "$B > 0.1 && $D >= 10"
      ]) == 1
    ])
    error_message = "The rule must fire on more than a tenth failed, out of at least ten calls."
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
    condition = {
      for panel in jsondecode(grafana_dashboard.flow["platform"].config_json).panels :
      panel.id => panel.targets[0].expression
      if contains([971, 972, 973, 974], panel.id)
      } == {
      971 = "filter msg = \"MCP call\" | stats count() as calls by bin(1h), clientId"
      972 = "filter msg = \"MCP call\" | fields coalesce(operation, tool, concat(\"openjii://\", resource)) as target | stats count() as calls by bin(1h), target"
      973 = "filter msg = \"MCP call\" | stats count() as calls by bin(1h), outcome"
      974 = "filter msg = \"MCP call\" | fields coalesce(operation, tool, concat(\"openjii://\", resource)) as target | stats count() as calls by clientId, target, outcome | sort calls desc | limit 200"
    }
    error_message = "The Platform dashboard must chart calls and reads by agent, tool or address, and outcome from the backend's log lines."
  }

  assert {
    condition = alltrue([
      for panel in jsondecode(grafana_dashboard.flow["platform"].config_json).panels :
      panel.targets[0].logGroups[0].name == "/aws/ecs/backend-service-test"
      if contains([971, 972, 973, 974], panel.id)
    ])
    error_message = "The agent panels must read the backend's log group."
  }

  assert {
    condition = length(distinct([
      for panel in jsondecode(grafana_dashboard.flow["platform"].config_json).panels : panel.id
    ])) == length(jsondecode(grafana_dashboard.flow["platform"].config_json).panels)
    error_message = "Every panel on the Platform dashboard needs its own id."
  }
}
