locals {
  # Platform dashboard section: how Ask openJII's answers ended. The alert counts every failure
  # together, so this tells a provider error from the time limit and a restart. Collapsed, so its
  # Logs Insights scan runs only when opened.
  flow_assistant_panels = [merge(local.flow_row, {
    id        = 980
    title     = "Ask openJII"
    collapsed = true
    gridPos   = { h = 1, w = 24, x = 0, y = 0 }
    panels = [merge(local.agent_calls_chart, {
      id          = 981
      title       = "Answers by how they ended"
      description = "Answers per hour. **succeeded** and **stopped** by the researcher are no failures, and neither is **session_ended**, when they signed out or lost access. The rest are what the alert counts: **provider_error** and **provider_refused** from the model, **time_limit** after two minutes, **interrupted** by a restart, and **answer_too_long**."
      gridPos     = { h = 9, w = 24, x = 0, y = 1 }
      targets = [merge(local.agent_calls_query.agent, {
        expression  = "filter msg = \"Answer ended\" | fields coalesce(failureReason, state) as ending | stats count() as answers by bin(1h), ending"
        statsGroups = ["bin(1h)", "ending"]
      })]
    })]
  })]
}
