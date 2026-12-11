locals {
  # The backend writes one "MCP tool call" line per call an external agent makes. A later line may
  # name an API operation that one tool reaches, so tools are grouped by that operation when present.
  agent_calls_filter = "filter msg = \"MCP tool call\""
  agent_calls_target = local.dashboard_vars.ecs_log_group_name

  agent_calls_query = {
    for key, query in {
      agent   = { expression = "${local.agent_calls_filter} | stats count() as calls by bin(1h), clientId", groups = ["bin(1h)", "clientId"] }
      tool    = { expression = "${local.agent_calls_filter} | fields coalesce(operation, tool) as target | stats count() as calls by bin(1h), target", groups = ["bin(1h)", "target"] }
      outcome = { expression = "${local.agent_calls_filter} | stats count() as calls by bin(1h), outcome", groups = ["bin(1h)", "outcome"] }
      table   = { expression = "${local.agent_calls_filter} | fields coalesce(operation, tool) as target | stats count() as calls by clientId, target, outcome | sort calls desc | limit 200", groups = [] }
      } : key => {
      refId       = "A"
      datasource  = { type = "cloudwatch", uid = grafana_data_source.cloudwatch_logs_source.uid }
      queryMode   = "Logs"
      region      = var.aws_region
      id          = ""
      expression  = query.expression
      statsGroups = query.groups
      logGroups = [{
        accountId = data.aws_caller_identity.current.account_id
        arn       = "arn:aws:logs:${var.aws_region}:${data.aws_caller_identity.current.account_id}:log-group:${local.agent_calls_target}:*"
        name      = local.agent_calls_target
      }]
    }
  }

  agent_calls_chart = {
    type       = "timeseries"
    datasource = { type = "cloudwatch", uid = grafana_data_source.cloudwatch_logs_source.uid }
    fieldConfig = {
      defaults = {
        unit   = "short"
        color  = { mode = "palette-classic" }
        custom = { drawStyle = "bars", fillOpacity = 80, stacking = { mode = "normal", group = "A" }, showPoints = "never" }
      }
      overrides = []
    }
    options = {
      tooltip = { mode = "multi", sort = "desc" }
      legend  = { showLegend = true, displayMode = "table", placement = "right", calcs = ["sum"] }
    }
  }

  # Platform dashboard section: who calls which tools, and how many calls are refused or fail.
  flow_agent_panels = [
    merge(local.flow_row, { id = 970, title = "External agents", gridPos = { h = 1, w = 24, x = 0, y = 0 } }),
    merge(local.agent_calls_chart, {
      id          = 971
      title       = "Tool calls by agent"
      description = "Calls per hour from each agent, an AI assistant outside openJII that a researcher connected. An agent is the OAuth client it registered, so the same app installed twice shows twice."
      gridPos     = { h = 9, w = 12, x = 0, y = 1 }
      targets     = [local.agent_calls_query.agent]
    }),
    merge(local.agent_calls_chart, {
      id          = 972
      title       = "Tool calls by tool"
      description = "Calls per hour to each tool, whatever the agent."
      gridPos     = { h = 9, w = 12, x = 12, y = 1 }
      targets     = [local.agent_calls_query.tool]
    }),
    merge(local.agent_calls_chart, {
      id          = 973
      title       = "Tool calls by outcome"
      description = "**Refused** means the caller was turned away: no access, nothing by that ID, or arguments the tool does not take. **Failed** means the server could not answer, which is what the alert counts."
      gridPos     = { h = 9, w = 12, x = 0, y = 10 }
      targets     = [local.agent_calls_query.outcome]
    }),
    {
      id          = 974
      type        = "table"
      title       = "Calls per agent and tool"
      description = "Every agent, tool and outcome in the time range, most calls first."
      datasource  = { type = "cloudwatch", uid = grafana_data_source.cloudwatch_logs_source.uid }
      gridPos     = { h = 9, w = 12, x = 12, y = 10 }
      fieldConfig = {
        defaults = { noValue = "-", custom = { align = "auto", cellOptions = { type = "auto" } } }
        overrides = [
          { matcher = { id = "byName", options = "clientId" }, properties = [{ id = "displayName", value = "Agent" }] },
          { matcher = { id = "byName", options = "target" }, properties = [{ id = "displayName", value = "Tool" }] },
          { matcher = { id = "byName", options = "outcome" }, properties = [{ id = "displayName", value = "Outcome" }] },
          { matcher = { id = "byName", options = "calls" }, properties = [{ id = "displayName", value = "Calls" }] },
        ]
      }
      options = {
        showHeader = true
        cellHeight = "sm"
        footer     = { show = false, reducer = ["sum"], countRows = false, fields = "" }
      }
      targets = [local.agent_calls_query.table]
    },
  ]
}
