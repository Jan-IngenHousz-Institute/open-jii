mock_provider "aws" {
  alias = "us_east_1"

  mock_resource "aws_wafv2_web_acl" {
    defaults = { arn = "arn:aws:wafv2:us-east-1:123456789012:global/webacl/test/00000000-0000-0000-0000-000000000000" }
  }

  mock_resource "aws_cloudwatch_log_group" {
    defaults = { arn = "arn:aws:logs:us-east-1:123456789012:log-group:aws-waf-logs-test" }
  }
}

variables {
  service_name = "generic-rfi-test"
  environment  = "test"
}

run "count_query_and_body_only" {
  command = plan

  variables {
    count_generic_rfi_query_and_body = true
  }

  assert {
    condition = anytrue([
      for rule in aws_wafv2_web_acl.main.rule :
      length(rule.override_action[0].none) == 1 && {
        for override in one(rule.statement[0].managed_rule_group_statement).rule_action_override :
        override.name => [for action, config in one(override.action_to_use) : action if length(config) > 0]
        } == {
        GenericRFI_QUERYARGUMENTS = ["count"]
        GenericRFI_BODY           = ["count"]
      }
      if rule.name == "AWSManagedRulesCommonRuleSet"
    ])
    error_message = "Only GenericRFI query and body matches should switch to count."
  }
}

run "keep_managed_actions_by_default" {
  command = plan

  assert {
    condition = anytrue([
      for rule in aws_wafv2_web_acl.main.rule :
      length(one(rule.statement[0].managed_rule_group_statement).rule_action_override) == 0
      if rule.name == "AWSManagedRulesCommonRuleSet"
    ])
    error_message = "The common rule set must retain its default actions without an opt-in."
  }
}

run "combine_overrides_with_uploads_and_page_regeneration" {
  command = plan

  variables {
    count_generic_rfi_query_and_body = true
    allow_page_regeneration          = true
    managed_rules_excluded_paths     = ["/ingest"]
    large_body_bypass_routes = [
      { method = "POST", search_string = "/upload", positional_constraint = "ENDS_WITH" },
      { method = "POST", search_string = "/api/v1/macros", positional_constraint = "STARTS_WITH" }
    ]
  }

  assert {
    condition = anytrue([
      for rule in aws_wafv2_web_acl.main.rule :
      length(rule.override_action[0].none) == 1 && {
        for override in one(rule.statement[0].managed_rule_group_statement).rule_action_override :
        override.name => [for action, config in one(override.action_to_use) : action if length(config) > 0]
        } == {
        SizeRestrictions_BODY     = ["count"]
        NoUserAgent_HEADER        = ["count"]
        GenericRFI_QUERYARGUMENTS = ["count"]
        GenericRFI_BODY           = ["count"]
      }
      if rule.name == "AWSManagedRulesCommonRuleSet"
    ])
    error_message = "The common rule set must count exactly the two GenericRFI rules and the upload and regeneration exceptions."
  }

  assert {
    condition = anytrue([
      for rule in aws_wafv2_web_acl.main.rule :
      length(rule.override_action[0].none) == 1 &&
      length(one(rule.statement[0].managed_rule_group_statement).rule_action_override) == 0 &&
      one(rule.statement[0].managed_rule_group_statement).scope_down_statement[0].not_statement[0].statement[0].byte_match_statement[0].search_string == "/ingest"
      if rule.name == "AWSManagedRulesKnownBadInputsRuleSet"
    ])
    error_message = "Known Bad Inputs must keep its managed actions and the /ingest exclusion."
  }
}
