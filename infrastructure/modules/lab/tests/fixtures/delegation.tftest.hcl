run "first_live_keeps_workers_paused" {
  command = plan
  variables { lab_stage = "live" }
  override_data {
    target = data.aws_route53_records.lab_parent
    values = { resource_record_sets = [] }
  }
  assert {
    condition     = local.lab_aliases && !local.lab_delegated && !var.lab_notifications && !jsondecode(file("lab.auto.tfvars.json")).lab_notifications && !var.lab_telemetry
    error_message = "The first live release must not turn on delivery or sync."
  }
}

run "handoff_has_no_parent_addresses_or_delegation" {
  command = plan
  variables { lab_stage = "handoff" }
  assert {
    condition     = length(module.lab_subdomain_delegation) == 0 && !local.lab_aliases && length(module.lab) == 1
    error_message = "Handoff must leave the prepared service in place with no parent NS or addresses."
  }
}

run "reject_skip_to_live" {
  command = plan
  variables { lab_stage = "live" }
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
  variables { lab_stage = "imported" }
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
