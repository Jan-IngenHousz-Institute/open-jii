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
      length(rule.override_action[0].none) == 1 && toset([
        for override in one(rule.statement[0].managed_rule_group_statement).rule_action_override :
        override.name if length(override.action_to_use[0].count) == 1
      ]) == toset(["GenericRFI_QUERYARGUMENTS", "GenericRFI_BODY"])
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
