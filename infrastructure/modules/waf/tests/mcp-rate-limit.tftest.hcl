mock_provider "aws" {
  alias = "us_east_1"

  mock_resource "aws_wafv2_web_acl" {
    defaults = { arn = "arn:aws:wafv2:us-east-1:123456789012:global/webacl/test/00000000-0000-0000-0000-000000000000" }
  }

  mock_resource "aws_cloudwatch_log_group" {
    defaults = { arn = "arn:aws:logs:us-east-1:123456789012:log-group:aws-waf-logs-test" }
  }
}

run "mcp_ip_rule_blocks_with_general_count" {
  command = plan

  variables {
    service_name              = "mcp-rate-test"
    environment               = "test"
    rate_limit_action         = "count"
    enable_mcp_rate_limit     = true
    protected_request_headers = ["authorization", "mcp-name"]
  }

  assert {
    condition = length([
      for rule in aws_wafv2_web_acl.main.rule : rule
      if rule.name == "McpIpRateLimitRule" &&
      length(rule.action[0].block) == 1 &&
      one(rule.statement[0].rate_based_statement).aggregate_key_type == "IP" &&
      one(rule.statement[0].rate_based_statement).limit == 600 &&
      one(rule.statement[0].rate_based_statement).evaluation_window_sec == 60
    ]) == 1
    error_message = "The MCP source IP limit must block when the general limit counts."
  }

  assert {
    condition = length([
      for rule in aws_wafv2_web_acl.main.rule : rule
      if rule.name == "McpRateLimitRule" &&
      length(rule.action[0].block) == 1 &&
      one(rule.statement[0].rate_based_statement).aggregate_key_type == "CUSTOM_KEYS" &&
      one(rule.statement[0].rate_based_statement).limit == 60 &&
      one(rule.statement[0].rate_based_statement).evaluation_window_sec == 60 &&
      try(one(one(rule.statement[0].rate_based_statement).custom_key).header[0].name, "") == "authorization"
    ]) == 1
    error_message = "The MCP caller rule must block at 60 requests per minute by Authorization header."
  }

  assert {
    condition = anytrue([
      for protection in try(one(aws_wafv2_web_acl.main.data_protection_config).data_protection, []) :
      protection.action == "SUBSTITUTION" &&
      !protection.exclude_rate_based_details &&
      !protection.exclude_rule_match_details &&
      one(protection.field).field_type == "SINGLE_HEADER" &&
      contains(one(protection.field).field_keys, "authorization") &&
      contains(one(protection.field).field_keys, "mcp-name")
    ])
    error_message = "WAF must substitute Authorization and Mcp-Name in its logs, samples, rate-based and rule-match details."
  }
}

run "mcp_endpoint_requires_mcp_name_protection" {
  command = plan

  variables {
    service_name              = "mcp-rate-test"
    environment               = "test"
    enable_mcp_rate_limit     = true
    protected_request_headers = ["authorization"]
  }

  expect_failures = [aws_wafv2_web_acl.main]
}
