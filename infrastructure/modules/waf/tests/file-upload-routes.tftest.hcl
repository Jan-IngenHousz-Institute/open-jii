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

run "the_script_body_rule_blocks_by_label_outside_file_upload_routes" {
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
    condition = length([
      for rule in aws_wafv2_web_acl.main.rule : rule
      if rule.name == "AWSManagedRulesCommonRuleSet" && toset([
        for override in rule.statement[0].managed_rule_group_statement[0].rule_action_override :
        override.name if length(override.action_to_use[0].count) == 1
      ]) == toset(["SizeRestrictions_BODY", "CrossSiteScripting_BODY"])
    ]) == 1
    error_message = "The core rule set must count only CrossSiteScripting_BODY, next to SizeRestrictions_BODY: the file path and metadata address rules keep blocking."
  }

  assert {
    condition = length([
      for rule in aws_wafv2_web_acl.main.rule : rule
      if rule.name == "BlockScriptBodyRule" && length(rule.action[0].block) == 1 &&
      rule.statement[0].and_statement[0].statement[0].label_match_statement[0].key == "awswaf:managed:aws:core-rule-set:CrossSiteScripting_Body"
    ]) == 1
    error_message = "BlockScriptBodyRule must block on the label of the counted script rule."
  }

  assert {
    condition = length([
      for rule in aws_wafv2_web_acl.main.rule : rule
      if rule.name == "BlockScriptBodyRule" && length(rule.statement[0].and_statement[0].statement) == 2 && alltrue([
        for route in slice(rule.statement[0].and_statement[0].statement, 1, 2) :
        route.not_statement[0].statement[0].and_statement[0].statement[0].byte_match_statement[0].search_string == "POST" &&
        route.not_statement[0].statement[0].and_statement[0].statement[1].regex_match_statement[0].regex_string == "^/api/v1/experiments/[0-9a-fA-F-]{36}/data/uploads$"
      ])
    ]) == 1
    error_message = "BlockScriptBodyRule must leave out only the file upload route, by method and path."
  }

  assert {
    condition = length([
      for core in aws_wafv2_web_acl.main.rule : core
      if core.name == "AWSManagedRulesCommonRuleSet" && anytrue([
        for block in aws_wafv2_web_acl.main.rule :
        block.name == "BlockScriptBodyRule" && core.priority < block.priority && anytrue([
          for allow in aws_wafv2_web_acl.main.rule :
          allow.name == "AllowLargeBodyRule" && block.priority < allow.priority
        ])
      ])
    ]) == 1
    error_message = "BlockScriptBodyRule must run after the core rule set writes its label and before AllowLargeBodyRule ends evaluation with an allow."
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
      for rule in aws_wafv2_web_acl.main.rule : rule.name != "BlockScriptBodyRule"
    ])
    error_message = "BlockScriptBodyRule exists only when file upload routes are set."
  }

  assert {
    condition = length([
      for rule in aws_wafv2_web_acl.main.rule : rule
      if rule.name == "AWSManagedRulesCommonRuleSet" && length(rule.statement[0].managed_rule_group_statement[0].rule_action_override) == 0
    ]) == 1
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
    condition = length([
      for rule in aws_wafv2_web_acl.main.rule : rule
      if rule.name == "AWSManagedRulesCommonRuleSet" && [
        for override in rule.statement[0].managed_rule_group_statement[0].rule_action_override :
        override.name if length(override.action_to_use[0].count) == 1
      ] == ["GenericRFI_QUERYARGUMENTS", "GenericRFI_BODY", "CrossSiteScripting_BODY"]
    ]) == 1
    error_message = "The core rule set must count the two loopback rules and the script rule, each once."
  }

  assert {
    condition = length([
      for rule in aws_wafv2_web_acl.main.rule : rule
      if rule.name == "BlockScriptBodyRule" && length(rule.action[0].block) == 1
    ]) == 1
    error_message = "BlockScriptBodyRule must still block while loopback redirects are counted on every route."
  }
}

run "every_rule_keeps_its_place_without_agents" {
  command = plan

  variables {
    service_name              = "backend"
    enable_bot_control        = true
    blocked_countries         = ["AQ"]
    allow_page_regeneration   = true
    protected_request_headers = ["authorization", "mcp-name"]
    enable_mcp_rate_limit     = true
    read_rate_limit           = { path_regex = "^/tables$", limit = 2500 }
    file_upload_routes = [
      { method = "POST", path_regex = "^/api/v1/experiments/[0-9a-fA-F-]{36}/data/uploads$" },
    ]
    large_body_bypass_routes = [
      { method = "POST", search_string = "/uploads", positional_constraint = "ENDS_WITH" },
    ]
  }

  assert {
    condition = { for rule in aws_wafv2_web_acl.main.rule : rule.name => rule.priority } == {
      BlockSensitivePaths                  = 0
      AWSManagedRulesCommonRuleSet         = 1
      BlockScriptBodyRule                  = 2
      AWSManagedRulesKnownBadInputsRuleSet = 3
      AWSManagedRulesBotControlRuleSet     = 4
      RateLimitRule                        = 5
      GeoBlockRule                         = 6
      AllowLargeBodyRule                   = 7
      BlockNoUserAgentRule                 = 8
      ReadRateLimitRule                    = 9
      McpIpRateLimitRule                   = 10
      McpRateLimitRule                     = 11
    }
    error_message = "BlockScriptBodyRule must come right after the core rule set and share no priority."
  }
}

run "agents_and_file_uploads_share_one_script_rule" {
  command = plan

  variables {
    service_name                     = "backend"
    allow_agents                     = true
    count_generic_rfi_query_and_body = true
    enable_bot_control               = true
    blocked_countries                = ["AQ"]
    allow_page_regeneration          = true
    protected_request_headers        = ["authorization", "mcp-name"]
    enable_mcp_rate_limit            = true
    read_rate_limit                  = { path_regex = "^/tables$", limit = 2500 }
    file_upload_routes = [
      { method = "POST", path_regex = "^/api/v1/experiments/[0-9a-fA-F-]{36}/data/uploads$" },
    ]
    large_body_bypass_routes = [
      { method = "POST", search_string = "/uploads", positional_constraint = "ENDS_WITH" },
    ]
  }

  assert {
    condition = { for rule in aws_wafv2_web_acl.main.rule : rule.name => rule.priority } == {
      BlockSensitivePaths                  = 0
      AWSManagedRulesCommonRuleSet         = 1
      BlockMetadataAddress                 = 2
      BlockMetadataQuery                   = 3
      BlockMetadataBody                    = 4
      BlockFilePathBody                    = 5
      BlockMissingUserAgent                = 6
      BlockScriptBodyRule                  = 7
      AWSManagedRulesKnownBadInputsRuleSet = 8
      AWSManagedRulesBotControlRuleSet     = 9
      RateLimitRule                        = 10
      GeoBlockRule                         = 11
      AllowLargeBodyRule                   = 12
      BlockNoUserAgentRule                 = 13
      ReadRateLimitRule                    = 14
      McpIpRateLimitRule                   = 15
      McpRateLimitRule                     = 16
    }
    error_message = "BlockScriptBodyRule must replace BlockScriptBody, before the upload allow, and share no priority."
  }

  assert {
    condition = one([
      for rule in aws_wafv2_web_acl.main.rule :
      length([
        for override in rule.statement[0].managed_rule_group_statement[0].rule_action_override : override
        if override.name == "CrossSiteScripting_BODY"
      ]) == 1 if rule.name == "AWSManagedRulesCommonRuleSet"
    ])
    error_message = "The core rule set must count the script rule once, also where agents are allowed."
  }

  assert {
    condition = one([
      for rule in aws_wafv2_web_acl.main.rule :
      length(rule.action[0].block) == 1 &&
      length(rule.statement[0].and_statement[0].statement) == 3 &&
      rule.statement[0].and_statement[0].statement[0].label_match_statement[0].key == "awswaf:managed:aws:core-rule-set:CrossSiteScripting_Body" &&
      rule.statement[0].and_statement[0].statement[1].not_statement[0].statement[0].regex_match_statement[0].regex_string == "^/mcp$" &&
      rule.statement[0].and_statement[0].statement[2].not_statement[0].statement[0].and_statement[0].statement[0].byte_match_statement[0].search_string == "POST" &&
      rule.statement[0].and_statement[0].statement[2].not_statement[0].statement[0].and_statement[0].statement[1].regex_match_statement[0].regex_string == "^/api/v1/experiments/[0-9a-fA-F-]{36}/data/uploads$"
      if rule.name == "BlockScriptBodyRule"
    ])
    error_message = "BlockScriptBodyRule must accept the script label on /mcp and the upload route only."
  }
}

run "a_web_acl_with_agents_accepts_scripts_on_upload_routes_only" {
  command = plan

  variables {
    service_name = "opennext"
    allow_agents = true
    file_upload_routes = [
      { method = "POST", path_regex = "^/files$" },
    ]
  }

  assert {
    condition = one([
      for rule in aws_wafv2_web_acl.main.rule :
      length(rule.statement[0].and_statement[0].statement) == 2 if rule.name == "BlockScriptBodyRule"
    ])
    error_message = "The web ACL has no MCP endpoint, so BlockScriptBodyRule must leave out the upload route alone."
  }

  assert {
    condition     = length(distinct([for rule in aws_wafv2_web_acl.main.rule : rule.priority])) == length(aws_wafv2_web_acl.main.rule)
    error_message = "Every rule needs its own priority."
  }
}
