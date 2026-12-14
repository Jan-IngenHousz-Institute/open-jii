mock_provider "aws" {}
mock_provider "aws" { alias = "lab_edge" }
mock_provider "random" {}

run "defaults_leave_lab_absent" {
  command = plan
  assert {
    condition     = var.lab_stage == "off" && jsondecode(file("lab.auto.tfvars.json")).lab_stage == "off" && length(module.lab) == 0 && length(module.lab[*].repository) == 0
    error_message = "The default cannot create Lab resources or add a replication filter."
  }
  assert {
    condition     = !var.lab_analytics && !var.analytics_recording_gate && !jsondecode(file("lab.auto.tfvars.json")).lab_analytics && !jsondecode(file("lab.auto.tfvars.json")).analytics_recording_gate
    error_message = "Enable analytics only after the separate rollout reviews."
  }
  assert {
    condition     = var.aurora_max_capacity == 1
    error_message = "Keep the platform's existing ceiling pending approval."
  }
}

run "unapproved_analytics" {
  command = plan
  variables {
    lab_analytics            = true
    analytics_recording_gate = true
  }
  expect_failures = [var.lab_analytics]
}
