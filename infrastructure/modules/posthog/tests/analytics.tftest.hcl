mock_provider "posthog" {}
variables {
  slack_webhook_url = "https://example.invalid"
}

run "without_lab" {
  command = plan
  assert {
    condition     = module.project_settings.cookieless_server_hash_mode == 0 && toset(module.project_settings.app_urls) == toset(["https://dev.openjii.org", "https://openjii.org", "http://localhost:3000"])
    error_message = "Keep the existing project URLs and cookieless policy before approval."
  }
}

run "production_only" {
  command = plan
  variables { lab_analytics = true }
  assert {
    condition     = module.project_settings.cookieless_server_hash_mode == 0 && toset(module.project_settings.app_urls) == toset(["https://dev.openjii.org", "https://openjii.org", "http://localhost:3000", "https://lab.openjii.org"])
    error_message = "Only production Lab joins the application list, without enabling cookieless events."
  }
}

run "preserve_untagged_history" {
  command = plan
  assert {
    condition = length(merge([for dashboard in values(module.dashboard) : dashboard.queries]...)) == 18 && alltrue(flatten([
      for dashboard in values(module.dashboard) : [
        for key, value in dashboard.queries : jsondecode(value).source.properties.type == "AND" &&
        jsonencode(jsondecode(value).source.properties.values) == jsonencode(concat(try(local.queries[key].source.properties.values, []), [{
          type = "OR"
          values = [
            { type = "event", key = "service", operator = "is_not", value = ["lab"] },
            { type = "event", key = "service", operator = "is_not_set", value = "is_not_set" }
          ]
        }]))
      ]
    ]))
    error_message = "Keep existing flag conditions and count untagged history while excluding Lab on every web tile."
  }
}
