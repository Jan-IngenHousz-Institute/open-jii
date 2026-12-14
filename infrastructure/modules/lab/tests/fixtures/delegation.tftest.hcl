override_data {
  target = data.aws_ecs_service.lab_candidate
  values = { running_count = 1, desired_count = 1, task_definition = "candidate" }
}
override_data {
  target = data.aws_ssm_parameter.lab_release
  values = { value = "{ \"importVersion\":4, \"stage\":\"imported\", \"sha\":\"release\", \"image\":\"digest\", \"web\":\"candidate\" }" }
}
override_data {
  target = data.aws_route53_records.lab_parent
  values = { resource_record_sets = [] }
}
override_data {
  target = data.aws_caller_identity.current
  values = { account_id = "123456789012" }
}

run "first_live_keeps_workers_paused" {
  command = plan
  variables {
    lab_stage          = "live"
    lab_import_version = 4
  }
  override_data {
    target = data.aws_ssm_parameter.lab_import
    values = { version = 4, type = "SecureString", value = "{ \"verified\":true, \"expires\":\"2099-01-01T00:00:00Z\", \"sha\":\"release\", \"image\":\"digest\" }" }
  }
  override_data {
    target = data.aws_route53_records.lab_parent
    values = { resource_record_sets = [] }
  }
  assert {
    condition     = local.lab_aliases && !local.lab_delegated && !var.lab_notifications && !jsondecode(file("lab.auto.tfvars.json")).lab_notifications && !var.lab_telemetry
    error_message = "The first live release must not turn on delivery or sync."
  }
}

run "reject_handoff_without_import" {
  command = plan
  variables {
    lab_stage          = "handoff"
    lab_import_version = 4
  }
  override_data {
    target = data.aws_ecs_service.lab_candidate
    values = { running_count = 1, desired_count = 1, task_definition = "candidate" }
  }
  override_data {
    target = data.aws_ssm_parameter.lab_release
    values = { value = "{ \"importVersion\":4, \"stage\":\"imported\", \"sha\":\"release\", \"image\":\"digest\", \"web\":\"candidate\" }" }
  }
  override_data {
    target = data.aws_ssm_parameter.lab_import
    values = { version = 4, type = "SecureString", value = "{}" }
  }
  expect_failures = [data.aws_ssm_parameter.lab_import]
}

run "reject_live_without_verification" {
  command = plan
  variables {
    lab_stage          = "live"
    lab_import_version = 4
  }
  override_data {
    target = data.aws_route53_records.lab_parent
    values = { resource_record_sets = [] }
  }
  override_data {
    target = data.aws_ssm_parameter.lab_import
    values = { version = 4, type = "SecureString", value = "{\"verified\":false}" }
  }
  expect_failures = [data.aws_ssm_parameter.lab_import]
}

run "reject_stale_release_at_handoff" {
  command = plan
  variables {
    lab_stage          = "handoff"
    lab_import_version = 4
  }
  override_data {
    target = data.aws_ecs_service.lab_candidate
    values = { running_count = 1, desired_count = 1, task_definition = "candidate" }
  }
  override_data {
    target = data.aws_ssm_parameter.lab_import
    values = { version = 4, type = "SecureString", value = "{ \"verified\":true, \"expires\":\"2099-01-01T00:00:00Z\", \"sha\":\"release\", \"image\":\"digest\" }" }
  }
  override_data {
    target = data.aws_ssm_parameter.lab_release
    values = { value = "{ \"importVersion\":4, \"stage\":\"imported\", \"sha\":\"different\", \"image\":\"digest\", \"web\":\"candidate\" }" }
  }
  expect_failures = [data.aws_ssm_parameter.lab_release]
}

run "reject_stopped_candidate_at_handoff" {
  command = plan
  variables {
    lab_stage          = "handoff"
    lab_import_version = 4
  }
  override_data {
    target = data.aws_ssm_parameter.lab_release
    values = { value = "{ \"importVersion\":4, \"stage\":\"imported\", \"sha\":\"release\", \"image\":\"digest\", \"web\":\"candidate\" }" }
  }
  override_data {
    target = data.aws_ssm_parameter.lab_import
    values = { version = 4, type = "SecureString", value = "{ \"verified\":true, \"expires\":\"2099-01-01T00:00:00Z\", \"sha\":\"release\", \"image\":\"digest\" }" }
  }
  override_data {
    target = data.aws_ecs_service.lab_candidate
    values = { running_count = 0, desired_count = 0, task_definition = "candidate" }
  }
  expect_failures = [data.aws_ecs_service.lab_candidate]
}

run "verified_handoff_keeps_the_candidate" {
  command = plan
  variables {
    lab_stage          = "handoff"
    lab_import_version = 4
  }
  override_data {
    target = data.aws_ecs_service.lab_candidate
    values = { running_count = 1, desired_count = 1, task_definition = "candidate" }
  }
  override_data {
    target = data.aws_ssm_parameter.lab_release
    values = { value = "{ \"importVersion\":4, \"stage\":\"imported\", \"sha\":\"release\", \"image\":\"digest\", \"web\":\"candidate\" }" }
  }
  override_data {
    target = data.aws_ssm_parameter.lab_import
    values = { version = 4, type = "SecureString", value = "{ \"verified\":true, \"expires\":\"2099-01-01T00:00:00Z\", \"sha\":\"release\", \"image\":\"digest\" }" }
  }
  assert {
    condition     = length(module.lab_subdomain_delegation) == 0 && !local.lab_aliases && length(module.lab) == 1
    error_message = "Handoff must leave the prepared service in place with no parent NS or addresses."
  }
}

run "reject_skip_to_live" {
  command = plan
  variables {
    lab_stage          = "live"
    lab_import_version = 4
  }
  override_data {
    target = data.aws_ssm_parameter.lab_import
    values = { version = 4, type = "SecureString", value = "{ \"verified\":true, \"expires\":\"2099-01-01T00:00:00Z\", \"sha\":\"release\", \"image\":\"digest\" }" }
  }
  override_data {
    target = data.aws_route53_records.lab_parent
    values = { resource_record_sets = [{
      type                       = "NS", name = "lab.openjii.org.", ttl = 3600, resource_records = []
      alias_target               = null, cidr_routing_config = null, failover = null
      geolocation                = null, geoproximity_location = null, health_check_id = null
      multi_value_answer         = false, region = null, set_identifier = null
      traffic_policy_instance_id = null, weight = null
    }] }
  }
  expect_failures = [data.aws_route53_records.lab_parent]
}

run "reject_skip_back_to_delegation" {
  command = plan
  variables {
    lab_stage          = "imported"
    lab_import_version = 4
  }
  override_data {
    target = data.aws_route53_records.lab_parent
    values = { resource_record_sets = [{
      type                       = "AAAA", name = "lab.openjii.org.", ttl = 3600, resource_records = []
      alias_target               = null, cidr_routing_config = null, failover = null
      geolocation                = null, geoproximity_location = null, health_check_id = null
      multi_value_answer         = false, region = null, set_identifier = null
      traffic_policy_instance_id = null, weight = null
    }] }
  }
  expect_failures = [data.aws_route53_records.lab_parent]
}

run "prod_keeps_delegation" {
  command = plan
  assert {
    condition     = length(module.lab_subdomain_delegation) == 1 && jsondecode(file("lab.auto.tfvars.json")).aurora_max_capacity == 1
    error_message = "Preserve the delegation and committed production cap pending approval."
  }
}

run "reject_forward_handoff_with_live_receipt" {
  command = plan
  variables {
    lab_stage          = "handoff"
    lab_import_version = 4
  }
  override_data {
    target = data.aws_ssm_parameter.lab_import
    values = { version = 4, type = "SecureString", value = "{ \"verified\":true, \"expires\":\"2099-01-01T00:00:00Z\", \"sha\":\"release\", \"image\":\"digest\" }" }
  }
  override_data {
    target = data.aws_ssm_parameter.lab_release
    values = { value = "{ \"stage\":\"live\", \"web\":\"candidate\" }" }
  }
  expect_failures = [data.aws_ssm_parameter.lab_release]
}

run "reject_forward_handoff_with_stale_version" {
  command = plan
  variables {
    lab_stage          = "handoff"
    lab_import_version = 4
  }
  override_data {
    target = data.aws_ssm_parameter.lab_import
    values = { version = 4, type = "SecureString", value = "{ \"verified\":true, \"expires\":\"2099-01-01T00:00:00Z\", \"sha\":\"release\", \"image\":\"digest\" }" }
  }
  override_data {
    target = data.aws_ssm_parameter.lab_release
    values = { value = "{ \"stage\":\"imported\", \"sha\":\"release\", \"image\":\"digest\", \"web\":\"candidate\", \"importVersion\":3 }" }
  }
  expect_failures = [data.aws_ssm_parameter.lab_release]
}

run "reject_expired_live" {
  command = plan
  variables {
    lab_stage          = "live"
    lab_import_version = 4
  }
  override_data {
    target = data.aws_ssm_parameter.lab_import
    values = { version = 4, type = "SecureString", value = "{\"verified\": true, \"expires\": \"2000-01-01T00:00:00Z\", \"sha\": \"release\", \"image\": \"digest\"}" }
  }
  expect_failures = [data.aws_ssm_parameter.lab_import]
}

run "reject_expired_handoff" {
  command = plan
  variables {
    lab_stage          = "handoff"
    lab_import_version = 4
  }
  override_data {
    target = data.aws_ssm_parameter.lab_import
    values = { version = 4, type = "SecureString", value = "{\"verified\": true, \"expires\": \"2000-01-01T00:00:00Z\", \"sha\": \"release\", \"image\": \"digest\"}" }
  }
  expect_failures = [data.aws_ssm_parameter.lab_import]
}

run "reject_implicit_rollback" {
  command = plan
  variables {
    lab_stage          = "imported"
    lab_import_version = 4
  }
  expect_failures = [data.aws_route53_records.lab_parent]
}

run "explicit_rollback_restores_delegation" {
  command = plan
  variables {
    lab_stage          = "imported"
    lab_import_version = 4
    lab_rollback       = true
  }
  assert {
    condition     = local.lab_delegated && !local.lab_aliases
    error_message = "A recorded rollback may restore NS only on an empty parent."
  }
}

run "reject_wrong_pinned_version" {
  command = plan
  variables {
    lab_stage          = "handoff"
    lab_import_version = 5
  }
  override_data {
    target = data.aws_ssm_parameter.lab_import
    values = { version = 4, type = "SecureString", value = "{ \"verified\":true, \"expires\":\"2099-01-01T00:00:00Z\", \"sha\":\"release\", \"image\":\"digest\" }" }
  }
  expect_failures = [data.aws_ssm_parameter.lab_import]
}

run "reject_key_before_edge" {
  command = plan
  variables {
    lab_analytics      = true
    lab_stage          = "live"
    lab_import_version = 4
  }
  override_data {
    target = data.aws_ssm_parameter.lab_import
    values = { version = 4, type = "SecureString", value = "{ \"verified\":true, \"expires\":\"2099-01-01T00:00:00Z\", \"sha\":\"release\", \"image\":\"digest\" }" }
  }
  override_data {
    target = data.aws_route53_records.lab_parent
    values = { resource_record_sets = [] }
  }
  expect_failures = [var.lab_analytics]
}
