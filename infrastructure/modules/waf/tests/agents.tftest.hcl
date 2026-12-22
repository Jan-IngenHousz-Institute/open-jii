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

run "managed_actions_by_default" {
  command = plan

  assert {
    condition     = !anytrue([for rule in aws_wafv2_web_acl.main.rule : startswith(rule.name, "BlockMetadata")]) && local.priority_shift == 0
    error_message = "Leave the managed actions alone unless the ACL allows agents."
  }
}

run "backend_agents" {
  command = plan

  variables {
    allow_agents                     = true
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
      BlockMetadataAddress                 = 2
      BlockMetadataQuery                   = 3
      BlockMetadataBody                    = 4
      BlockScriptBody                      = 5
      BlockFilePathBody                    = 6
      BlockMissingUserAgent                = 7
      AWSManagedRulesKnownBadInputsRuleSet = 8
      AWSManagedRulesBotControlRuleSet     = 9
      RateLimitRule                        = 10
      GeoBlockRule                         = 11
      AllowLargeBodyRule                   = 12
      ReadRateLimitRule                    = 14
      McpIpRateLimitRule                   = 15
      McpRateLimitRule                     = 16
    }
    error_message = "Block the counted labels before the other managed groups, limits and upload allow."
  }

  assert {
    condition = one([
      for rule in aws_wafv2_web_acl.main.rule : {
        for override in one(rule.statement[0].managed_rule_group_statement).rule_action_override :
        override.name => [for action, config in one(override.action_to_use) : action if length(config) > 0]
        } == {
        EC2MetaDataSSRF_QUERYARGUMENTS = ["count"]
        EC2MetaDataSSRF_BODY           = ["count"]
        CrossSiteScripting_BODY        = ["count"]
        GenericLFI_BODY                = ["count"]
        NoUserAgent_HEADER             = ["count"]
        GenericRFI_QUERYARGUMENTS      = ["count"]
        GenericRFI_BODY                = ["count"]
        SizeRestrictions_BODY          = ["count"]
      } if rule.name == "AWSManagedRulesCommonRuleSet"
    ])
    error_message = "Count only the labels that a later rule blocks again."
  }

  assert {
    condition = {
      for rule in aws_wafv2_web_acl.main.rule : rule.name => [
        length(rule.action[0].block),
        rule.statement[0].and_statement[0].statement[0].label_match_statement[0].key,
        rule.statement[0].and_statement[0].statement[1].not_statement[0].statement[0].regex_match_statement[0].regex_string,
      ] if contains(keys(local.agent_guards), rule.name)
      } == {
      BlockMetadataQuery    = [1, "awswaf:managed:aws:core-rule-set:EC2MetaDataSSRF_QueryArguments", "^/api/v1/auth/"]
      BlockMetadataBody     = [1, "awswaf:managed:aws:core-rule-set:EC2MetaDataSSRF_Body", "^/(?:api/v1/auth/|mcp$)"]
      BlockScriptBody       = [1, "awswaf:managed:aws:core-rule-set:CrossSiteScripting_Body", "^/mcp$"]
      BlockFilePathBody     = [1, "awswaf:managed:aws:core-rule-set:GenericLFI_Body", "^/mcp$"]
      BlockMissingUserAgent = [1, "awswaf:managed:aws:core-rule-set:NoUserAgent_Header", "^/(?:\\.well-known/|api/v1/auth/|mcp$)"]
    }
    error_message = "Block each counted label again outside its own paths."
  }

  assert {
    condition = one([
      for rule in aws_wafv2_web_acl.main.rule :
      length(rule.action[0].block) == 1 &&
      toset([for s in rule.statement[0].and_statement[0].statement[0].or_statement[0].statement : s.label_match_statement[0].key]) == toset([
        "awswaf:managed:aws:core-rule-set:EC2MetaDataSSRF_QueryArguments", "awswaf:managed:aws:core-rule-set:EC2MetaDataSSRF_Body",
      ]) &&
      alltrue([for s in rule.statement[0].and_statement[0].statement[1].or_statement[0].statement : s.regex_match_statement[0].regex_string == local.metadata_address])
      if rule.name == "BlockMetadataAddress"
    ])
    error_message = "Keep metadata addresses blocked on every path, in the query and the body."
  }

  assert {
    condition = alltrue([
      for path, allowed in {
        "/api/v1/auth/oauth2/authorize"   = true
        "/api/v1/auth/oauth2/token"       = true
        "/api/v1/auth/sign-in/email-otp"  = true
        "/api/v1/auth/sign-in/social"     = true
        "/mcp"                            = true
        "/mcp/other"                      = false
        "/api/v1/experiments"             = false
        "/api/v1/authors"                 = false
        "/other/api/v1/auth/oauth2/token" = false
      } : can(regex(local.agent_guards.BlockMetadataBody.paths, path)) == allowed
    ])
    error_message = "Accept a local address in the sign-in and MCP requests only."
  }

  assert {
    condition = alltrue([
      for path, allowed in {
        "/.well-known/oauth-protected-resource/mcp"           = true
        "/.well-known/oauth-authorization-server/api/v1/auth" = true
        "/api/v1/auth/oauth2/token"                           = true
        "/mcp"                                                = true
        "/api/v1/experiments"                                 = false
        "/x/.well-known/oauth-protected-resource"             = false
        "/"                                                   = false
      } : can(regex(local.agent_guards.BlockMissingUserAgent.paths, path)) == allowed
    ])
    error_message = "Accept a missing User-Agent in app discovery, sign-in and MCP requests only."
  }

  assert {
    condition = alltrue([
      for text, blocked in {
        "http://169.254.169.254/latest/meta-data"       = true
        "http://169.254.170.2/v2/credentials"           = true
        "http://[fd00:ec2::254]/latest"                 = true
        "http://metadata.google.internal/"              = true
        "redirect_uri=http://127.0.0.1:43210/callback"  = false
        "redirect_uri=http://localhost:33418/"          = false
        "redirect_uri=http://[::1]:1455/oauth/callback" = false
      } : can(regex(local.metadata_address, text)) == blocked
    ])
    error_message = "Tell a local callback from a metadata service."
  }
}

run "web_agents" {
  command = plan

  variables {
    service_name = "opennext"
    allow_agents = true
  }

  assert {
    condition     = toset(keys(local.agent_guards)) == toset(["BlockMetadataBody", "BlockMetadataQuery"])
    error_message = "The web ACL has no MCP endpoint, so it keeps the managed script and file path rules."
  }

  assert {
    condition = alltrue([
      for path, allowed in {
        "/login"               = true
        "/en-US/login"         = true
        "/de-DE/register"      = true
        "/en-US/oauth/consent" = true
        "/oauth/consent"       = true
        "/en-US/platform"      = false
        "/en-US/login/other"   = false
        "/api/proxy"           = false
        "/x/en-US/login"       = false
      } : can(regex(local.sign_in_paths, path)) == allowed
    ])
    error_message = "Accept a local address on the login, registration and consent pages only."
  }
}
