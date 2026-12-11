locals {
  # The backend writes one "MCP call" line per tool call or address read an external agent makes.
  # A read names its kind of address, never the address. A later line may also name the API
  # operation one tool reached; tools are counted by tool, and the table shows the operation apart.
  agent_calls_filter = "filter msg = \"MCP call\""
  agent_calls_target = local.dashboard_vars.ecs_log_group_name
  agent_calls_what   = "fields coalesce(tool, concat(\"openjii://\", resource)) as target"
  agent_calls_limit  = 200

  agent_calls_query = {
    for key, query in {
      agent   = { expression = "${local.agent_calls_filter} | stats count() as calls by bin(1h), clientId", groups = ["bin(1h)", "clientId"] }
      tool    = { expression = "${local.agent_calls_filter} | ${local.agent_calls_what} | stats count() as calls by bin(1h), target", groups = ["bin(1h)", "target"] }
      outcome = { expression = "${local.agent_calls_filter} | stats count() as calls by bin(1h), outcome", groups = ["bin(1h)", "outcome"] }
      table   = { expression = "${local.agent_calls_filter} | ${local.agent_calls_what}, coalesce(operation, \"-\") as operationName | stats count() as calls by clientId, target, operationName, outcome | sort calls desc | limit ${local.agent_calls_limit}", groups = [] }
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

  # Platform dashboard section: which agents call which tools and read which addresses, and how
  # many are refused or fail. Collapsed, so its four Logs Insights scans run only when opened.
  flow_agent_panels = [merge(local.flow_row, {
    id        = 970
    title     = "External agents"
    collapsed = true
    gridPos   = { h = 1, w = 24, x = 0, y = 0 }
    panels = [merge(local.agent_calls_chart, {
      id          = 971
      title       = "Calls and reads by agent"
      description = "Tool calls and address reads per hour from each agent, an AI assistant outside openJII that a researcher connected. An agent is the OAuth client it registered, so the same app installed twice shows twice."
      gridPos     = { h = 9, w = 12, x = 0, y = 1 }
      targets     = [local.agent_calls_query.agent]
      }),
      merge(local.agent_calls_chart, {
        id          = 972
        title       = "Calls and reads by tool or address"
        description = "Calls per hour to each tool, and reads per hour of each kind of address, such as openjii://experiment, whatever the agent."
        gridPos     = { h = 9, w = 12, x = 12, y = 1 }
        targets     = [local.agent_calls_query.tool]
      }),
      merge(local.agent_calls_chart, {
        id          = 973
        title       = "Calls and reads by outcome"
        description = "**Refused** means the caller was turned away: no access, nothing by that ID, or arguments the tool or address does not take. **Failed** means the server could not answer, which is what the alert counts."
        gridPos     = { h = 9, w = 12, x = 0, y = 10 }
        targets     = [local.agent_calls_query.outcome]
      }),
      {
        id          = 974
        type        = "table"
        title       = "Calls and reads per agent, tool and address (top ${local.agent_calls_limit})"
        description = "The ${local.agent_calls_limit} largest groups of agent, tool or kind of address, API operation and outcome in the time range, most first. Groups past ${local.agent_calls_limit} are left out."
        datasource  = { type = "cloudwatch", uid = grafana_data_source.cloudwatch_logs_source.uid }
        gridPos     = { h = 9, w = 12, x = 12, y = 10 }
        fieldConfig = {
          defaults = { noValue = "-", custom = { align = "auto", cellOptions = { type = "auto" } } }
          overrides = [
            { matcher = { id = "byName", options = "clientId" }, properties = [{ id = "displayName", value = "Agent" }] },
            { matcher = { id = "byName", options = "target" }, properties = [{ id = "displayName", value = "Tool or address" }] },
            { matcher = { id = "byName", options = "operationName" }, properties = [{ id = "displayName", value = "Operation" }] },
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
    }]
  })]
}
