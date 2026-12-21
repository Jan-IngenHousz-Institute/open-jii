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
  service_name = "backend"
  environment  = "dev"
}

run "no_exception_by_default" {
  command = plan

  assert {
    condition     = alltrue([for rule in aws_wafv2_web_acl.main.rule : rule.name != "BlockMetadataQuery"])
    error_message = "Only the backend serving desktop authorization needs a label rule."
  }
}

run "restore_the_metadata_block_before_any_allow" {
  command = plan

  variables {
    oauth_loopback_api_domain        = "api.dev.example.org"
    count_generic_rfi_query_and_body = true
    enable_bot_control               = true
    blocked_countries                = ["AQ"]
    protected_request_headers        = ["authorization", "mcp-name"]
    enable_mcp_rate_limit            = true
    read_rate_limit                  = { path_regex = "^/tables$", limit = 2500 }
    large_body_bypass_routes = [
      { method = "POST", search_string = "/upload", positional_constraint = "ENDS_WITH" }
    ]
  }

  assert {
    condition = { for rule in aws_wafv2_web_acl.main.rule : rule.name => rule.priority } == {
      BlockSensitivePaths                  = 0
      AWSManagedRulesCommonRuleSet         = 1
      BlockMetadataQuery                   = 2
      AWSManagedRulesKnownBadInputsRuleSet = 3
      AWSManagedRulesBotControlRuleSet     = 4
      RateLimitRule                        = 5
      GeoBlockRule                         = 6
      AllowLargeBodyRule                   = 7
      ReadRateLimitRule                    = 9
      McpIpRateLimitRule                   = 10
      McpRateLimitRule                     = 11
    }
    error_message = "Check the managed label immediately, before the other managed groups, limits and upload allow."
  }

  assert {
    condition = one([
      for rule in aws_wafv2_web_acl.main.rule :
      length(one(rule.override_action).none) == 1 && {
        for override in one(rule.statement[0].managed_rule_group_statement).rule_action_override :
        override.name => [for action, config in one(override.action_to_use) : action if length(config) > 0]
        } == {
        EC2MetaDataSSRF_QUERYARGUMENTS = ["count"]
        GenericRFI_QUERYARGUMENTS      = ["count"]
        GenericRFI_BODY                = ["count"]
        SizeRestrictions_BODY          = ["count"]
      }
      if rule.name == "AWSManagedRulesCommonRuleSet"
    ])
    error_message = "Only the metadata query rule should join the existing overrides."
  }

  assert {
    condition = one([
      for rule in aws_wafv2_web_acl.main.rule :
      length(rule.action[0].block) == 1 &&
      one(rule.statement[0].and_statement[0].statement[0].label_match_statement).scope == "LABEL" &&
      one(rule.statement[0].and_statement[0].statement[0].label_match_statement).key == "awswaf:managed:aws:core-rule-set:EC2MetaDataSSRF_QueryArguments"
      if rule.name == "BlockMetadataQuery"
    ])
    error_message = "Re-block the managed label after the rule group and before the upload allow."
  }

  assert {
    condition = one([
      for rule in aws_wafv2_web_acl.main.rule : one([
        for conditions in rule.statement[0].and_statement[0].statement[1].not_statement[0].statement[0].and_statement :
        length(conditions.statement) == 2 + length(local.oauth_query_patterns) &&
        one(conditions.statement[0].byte_match_statement).search_string == "GET" &&
        length(one(conditions.statement[0].byte_match_statement).field_to_match[0].method) == 1 &&
        one(conditions.statement[1].byte_match_statement).search_string == "/api/v1/auth/oauth2/authorize" &&
        length(one(conditions.statement[1].byte_match_statement).field_to_match[0].uri_path) == 1 &&
        alltrue([
          for item in slice(conditions.statement, 0, 2) :
          one(item.byte_match_statement).positional_constraint == "EXACTLY" &&
          one(one(item.byte_match_statement).text_transformation).type == "NONE"
          ]) && toset([
          for item in conditions.statement : one(item.regex_match_statement).regex_string
          if try(length(one(item.regex_match_statement).field_to_match[0].query_string) == 1 && one(one(item.regex_match_statement).text_transformation).type == "NONE", false)
        ]) == toset(local.oauth_query_patterns)
      ]) if rule.name == "BlockMetadataQuery"
    ])
    error_message = "Apply every query check only to the exact authorization GET."
  }

  assert {
    condition = alltrue([
      for query in [
        join("&", [
          "response_type=code", "client_id=https%3A%2F%2Fclient.example%2Fmetadata", "state=state-1",
          "code_challenge=${format("%043d", 1)}", "code_challenge_method=S256",
          "redirect_uri=http%3A%2F%2F127.0.0.1%3A65535%2Fcallback",
          "scope=openid+openjii%3Aread", "resource=https%3A%2F%2Fapi.dev.example.org%2Fmcp",
        ]),
        join("&", [
          "response_type=code", "client_id=https%3A%2F%2Fclient.example%2Fclient.json",
          "code_challenge=${format("%043d", 2)}", "code_challenge_method=S256",
          "redirect_uri=http%3A%2F%2Flocalhost%3A65535%2Fcallback", "state=state-1",
          "scope=openjii%3Aread", "prompt=consent", "resource=https%3A%2F%2Fapi.dev.example.org%2Fmcp",
        ]),
      ] :
      alltrue([for pattern in local.oauth_query_patterns : length(pattern) <= 200 && can(regex(pattern, query))]) &&
      alltrue([
        for invalid in [
          replace(query, "/127\\.0\\.0\\.1|localhost/", "other.example"),
          replace(query, "%3A65535", ".example%3A65535"),
          replace(query, "65535", "65536"),
          replace(query, "%2Fcallback", "%2Fcallback%3Fnext%3Dother"),
          replace(query, "redirect_uri=", "redirect_uri=other&redirect_uri="),
          replace(query, "state-1", "https%3A%2F%2Fother.example"),
          replace(query, "state-1", "state-1&extra=value"),
          replace(query, "client.example", "127.0.0.1"),
          replace(query, "S256", "plain"),
          replace(query, "api.dev.example.org", "api.example.org"),
          "${query}&extra=value",
        ] : !alltrue([for pattern in local.oauth_query_patterns : can(regex(pattern, invalid))])
      ])
    ])
    error_message = "Both desktop PKCE queries should qualify, but every altered query should retain the block."
  }
}
