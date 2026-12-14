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
