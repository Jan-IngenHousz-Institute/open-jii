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
  service_name = "file-upload-test"
  environment  = "test"
}

run "core_body_rules_block_by_label_outside_file_upload_routes" {
  command = plan

  variables {
    file_upload_routes = [
      { method = "POST", path_regex = "^/api/v1/experiments/[0-9a-fA-F-]{36}/data/uploads$" },
    ]
    large_body_bypass_routes = [
      { search_string = "/uploads", positional_constraint = "ENDS_WITH", method = "POST" },
    ]
  }

  assert {
    condition = alltrue([
      for rule in aws_wafv2_web_acl.main.rule :
      toset([
        for override in rule.statement[0].managed_rule_group_statement[0].rule_action_override :
        override.name if length(override.action_to_use[0].count) == 1
      ]) == toset(["SizeRestrictions_BODY", "CrossSiteScripting_BODY", "GenericLFI_BODY", "GenericRFI_BODY", "EC2MetaDataSSRF_BODY"])
      if rule.name == "AWSManagedRulesCommonRuleSet"
    ])
    error_message = "The core rule set must only count its four body rules a file can trip, next to SizeRestrictions_BODY."
  }

  assert {
    condition = alltrue([
      for rule in aws_wafv2_web_acl.main.rule :
      length(rule.action[0].block) == 1 &&
      toset([
        for label in rule.statement[0].and_statement[0].statement[0].or_statement[0].statement :
        label.label_match_statement[0].key
        ]) == toset([
        "awswaf:managed:aws:core-rule-set:CrossSiteScripting_Body",
        "awswaf:managed:aws:core-rule-set:GenericLFI_Body",
        "awswaf:managed:aws:core-rule-set:GenericRFI_Body",
        "awswaf:managed:aws:core-rule-set:EC2MetaDataSSRF_Body",
      ])
      if rule.name == "BlockCoreBodyRule"
    ])
    error_message = "BlockCoreBodyRule must block on the labels of the four counted body rules."
  }

  assert {
    condition = alltrue([
      for rule in aws_wafv2_web_acl.main.rule : alltrue([
        for route in slice(rule.statement[0].and_statement[0].statement, 1, length(rule.statement[0].and_statement[0].statement)) :
        route.not_statement[0].statement[0].and_statement[0].statement[0].byte_match_statement[0].search_string == "POST" &&
        route.not_statement[0].statement[0].and_statement[0].statement[1].regex_match_statement[0].regex_string == "^/api/v1/experiments/[0-9a-fA-F-]{36}/data/uploads$"
      ]) if rule.name == "BlockCoreBodyRule"
    ])
    error_message = "BlockCoreBodyRule must leave out only the file upload route, by method and path."
  }

  assert {
    condition = length([
      for core in aws_wafv2_web_acl.main.rule : core
      if core.name == "AWSManagedRulesCommonRuleSet" && anytrue([
        for block in aws_wafv2_web_acl.main.rule :
        block.name == "BlockCoreBodyRule" && core.priority < block.priority && anytrue([
          for allow in aws_wafv2_web_acl.main.rule :
          allow.name == "AllowLargeBodyRule" && block.priority < allow.priority
        ])
      ])
    ]) == 1
    error_message = "BlockCoreBodyRule must run after the core rule set writes its labels and before AllowLargeBodyRule ends evaluation with an allow."
  }

  assert {
    condition     = length(distinct([for rule in aws_wafv2_web_acl.main.rule : rule.priority])) == length(aws_wafv2_web_acl.main.rule)
    error_message = "Every rule needs its own priority."
  }
}

run "without_file_upload_routes_the_core_rule_set_blocks_itself" {
  command = plan

  assert {
    condition = alltrue([
      for rule in aws_wafv2_web_acl.main.rule : rule.name != "BlockCoreBodyRule"
    ])
    error_message = "BlockCoreBodyRule exists only when file upload routes are set."
  }

  assert {
    condition = alltrue([
      for rule in aws_wafv2_web_acl.main.rule : length(rule.statement[0].managed_rule_group_statement[0].rule_action_override) == 0
      if rule.name == "AWSManagedRulesCommonRuleSet"
    ])
    error_message = "Without file upload routes the core rule set overrides none of its rules."
  }
}

run "an_unanchored_path_regex_is_refused" {
  command = plan

  variables {
    file_upload_routes = [
      { method = "POST", path_regex = "/data/uploads" },
    ]
  }

  expect_failures = [var.file_upload_routes]
}

run "an_alternation_is_refused" {
  command = plan

  variables {
    file_upload_routes = [
      { method = "POST", path_regex = "^/api/v1/experiments/[0-9a-fA-F-]{36}/data/uploads$|/files$" },
    ]
  }

  expect_failures = [var.file_upload_routes]
}

run "a_capturing_group_is_refused" {
  command = plan

  variables {
    file_upload_routes = [
      { method = "POST", path_regex = "^/api/v1/experiments/([0-9a-f-]{36})/data/uploads$" },
    ]
  }

  expect_failures = [var.file_upload_routes]
}

run "loopback_redirects_stay_counted_beside_file_upload_routes" {
  command = plan

  variables {
    count_generic_rfi_query_and_body = true
    file_upload_routes = [
      { method = "POST", path_regex = "^/api/v1/experiments/[0-9a-fA-F-]{36}/data/uploads$" },
    ]
  }

  assert {
    condition = alltrue([
      for rule in aws_wafv2_web_acl.main.rule :
      length([
        for override in rule.statement[0].managed_rule_group_statement[0].rule_action_override :
        override if override.name == "GenericRFI_BODY"
      ]) == 1
      if rule.name == "AWSManagedRulesCommonRuleSet"
    ])
    error_message = "GenericRFI_BODY must be overridden to count exactly once."
  }

  assert {
    condition = alltrue([
      for rule in aws_wafv2_web_acl.main.rule :
      toset([
        for label in rule.statement[0].and_statement[0].statement[0].or_statement[0].statement :
        label.label_match_statement[0].key
        ]) == toset([
        "awswaf:managed:aws:core-rule-set:CrossSiteScripting_Body",
        "awswaf:managed:aws:core-rule-set:GenericLFI_Body",
        "awswaf:managed:aws:core-rule-set:EC2MetaDataSSRF_Body",
      ])
      if rule.name == "BlockCoreBodyRule"
    ])
    error_message = "BlockCoreBodyRule must not block GenericRFI_Body while loopback redirects are counted on every route."
  }

  assert {
    condition = length([
      for rule in aws_wafv2_web_acl.main.rule : rule
      if rule.name == "BlockCoreBodyRule" && length(rule.action[0].block) == 1
    ]) == 1
    error_message = "BlockCoreBodyRule must still block while loopback redirects are counted on every route."
  }
}
