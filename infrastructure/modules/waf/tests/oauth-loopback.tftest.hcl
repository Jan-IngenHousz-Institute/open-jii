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
    condition     = alltrue([for rule in aws_wafv2_web_acl.main.rule : !contains(["BlockMetadataQuery", "BlockMetadataBody"], rule.name)])
    error_message = "No desktop metadata rule should be installed by default."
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
      BlockMetadataBody                    = 3
      AWSManagedRulesKnownBadInputsRuleSet = 4
      AWSManagedRulesBotControlRuleSet     = 5
      RateLimitRule                        = 6
      GeoBlockRule                         = 7
      AllowLargeBodyRule                   = 8
      ReadRateLimitRule                    = 10
      McpIpRateLimitRule                   = 11
      McpRateLimitRule                     = 12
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
        EC2MetaDataSSRF_BODY           = ["count"]
        GenericRFI_QUERYARGUMENTS      = ["count"]
        GenericRFI_BODY                = ["count"]
        SizeRestrictions_BODY          = ["count"]
      }
      if rule.name == "AWSManagedRulesCommonRuleSet"
    ])
    error_message = "The backend must pair both managed metadata labels with their blocks."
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
    condition = one([
      for rule in aws_wafv2_web_acl.main.rule :
      length(rule.action[0].block) == 1 && length(rule.statement[0].and_statement[0].statement) == 4 &&
      rule.statement[0].and_statement[0].statement[0].label_match_statement[0].key == "awswaf:managed:aws:core-rule-set:EC2MetaDataSSRF_Body" &&
      alltrue([
        for i, path in ["/api/v1/auth/oauth2/consent", "/api/v1/auth/oauth2/public-client-prelogin", "/api/v1/auth/oauth2/token"] : one([
          for match in rule.statement[0].and_statement[0].statement[i + 1].not_statement[0].statement[0].and_statement :
          match.statement[0].byte_match_statement[0].search_string == "POST" &&
          length(match.statement[0].byte_match_statement[0].field_to_match[0].method) == 1 &&
          match.statement[1].byte_match_statement[0].search_string == path &&
          length(match.statement[1].byte_match_statement[0].field_to_match[0].uri_path) == 1 &&
          match.statement[2].byte_match_statement[0].field_to_match[0].single_header[0].name == "content-type" &&
          match.statement[2].byte_match_statement[0].search_string == (endswith(path, "/token") ? "application/x-www-form-urlencoded" : "application/json") &&
          alltrue([for t in slice(match.statement, 0, 3) : t.byte_match_statement[0].positional_constraint == "EXACTLY"]) &&
          length(match.statement[3].size_constraint_statement[0].field_to_match[0].query_string) == 1 &&
          match.statement[3].size_constraint_statement[0].comparison_operator == "EQ" &&
          match.statement[3].size_constraint_statement[0].size == 0 &&
          toset([for item in slice(match.statement, 4, length(match.statement)) : item.regex_match_statement[0].regex_string
            if item.regex_match_statement[0].field_to_match[0].body[0].oversize_handling == "NO_MATCH"
          ]) == toset(local.oauth_body_patterns[path])
        ])
      ]) if rule.name == "BlockMetadataBody"
    ])
    error_message = "Require each exact POST path, content type, empty URL query and fully inspected request body."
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
        join("&", [
          "response_type=code", "client_id=0b3f53ff-6553-4ba7-8fd8-582e4955f5e1", "state=state-1",
          "code_challenge=${format("%043d", 3)}", "code_challenge_method=S256",
          "redirect_uri=http%3A%2F%2F127.0.0.1%3A65535%2Fcallback",
          "scope=openjii%3Aread+openjii%3Aapi%3Aread+openjii%3Awrite+openjii%3Aapi%3Awrite", "prompt=consent", "resource=https%3A%2F%2Fapi.dev.example.org%2Fmcp",
        ]),
        # The field order and callback VS Code sends, then the callback OpenCode sends.
        join("&", [
          "client_id=https%3A%2F%2Fclient.example%2Fclient.json", "response_type=code", "state=state-1",
          "code_challenge=${format("%043d", 4)}", "code_challenge_method=S256", "scope=openjii%3Aread",
          "resource=https%3A%2F%2Fapi.dev.example.org%2Fmcp", "redirect_uri=http%3A%2F%2F127.0.0.1%3A65535%2F",
        ]),
        join("&", [
          "response_type=code", "client_id=https%3A%2F%2Fclient.example%2Fclient.json",
          "code_challenge=${format("%043d", 5)}", "code_challenge_method=S256",
          "redirect_uri=http%3A%2F%2F127.0.0.1%3A65535%2Fmcp%2Foauth%2Fcallback", "state=state-1",
          "scope=openjii%3Aread+offline_access", "resource=https%3A%2F%2Fapi.dev.example.org%2Fmcp", "prompt=consent",
        ]),
      ] :
      alltrue([for pattern in local.oauth_query_patterns : length(pattern) <= 200 && can(regex(pattern, query))]) &&
      alltrue([
        for invalid in [
          replace(query, "/127\\.0\\.0\\.1|localhost/", "other.example"),
          replace(query, "%3A65535", ".example%3A65535"),
          replace(query, "65535", "65536"),
          replace(query, "65535%2F", "65535%2F%3Fnext%3Dother"),
          replace(query, "65535%2F", "65535%2F..%2F%40other.example%2F"),
          replace(query, "65535%2F", "65535"),
          replace(query, "response_type=code", "extra=value"),
          replace(query, "response_type=code", "prompt=consent"),
          replace(query, "redirect_uri=", "redirect_uri=other&redirect_uri="),
          replace(query, "state-1", "https%3A%2F%2Fother.example"),
          replace(query, "state-1", "state-1&extra=value"),
          replace(query, "/client_id=[^&]+/", "client_id=https%3A%2F%2F127.0.0.1%2Fmetadata"),
          replace(query, "/client_id=[^&]+/", "client_id=0b3f53ff-6553-4ba7-8fd8-582e4955f5e10"),
          replace(query, "S256", "plain"),
          replace(query, "api.dev.example.org", "api.example.org"),
          "${query}&extra=value",
        ] : !alltrue([for pattern in local.oauth_query_patterns : can(regex(pattern, invalid))])
      ])
    ])
    error_message = "Desktop and registered PKCE queries should qualify, but every altered query should retain the block."
  }
}

run "web_continuation" {
  command = plan
  variables {
    service_name                     = "opennext"
    oauth_loopback_api_domain        = "api.dev.example.org"
    count_generic_rfi_query_and_body = true
    allow_page_regeneration          = true
    enable_bot_control               = true
    managed_rules_excluded_paths     = ["/ingest"]
  }

  assert {
    condition = alltrue([for rule in aws_wafv2_web_acl.main.rule : rule.name != "BlockMetadataBody"]) && one([
      for rule in aws_wafv2_web_acl.main.rule : alltrue([
        for override in one(rule.statement[0].managed_rule_group_statement).rule_action_override :
        override.name != "EC2MetaDataSSRF_BODY"
      ]) if rule.name == "AWSManagedRulesCommonRuleSet"
    ])
    error_message = "The web ACL must retain the managed body rule unchanged."
  }

  assert {
    condition = one([
      for rule in aws_wafv2_web_acl.main.rule : rule.priority == 2 && length(rule.action[0].block) == 1 &&
      rule.statement[0].and_statement[0].statement[0].label_match_statement[0].key == "awswaf:managed:aws:core-rule-set:EC2MetaDataSSRF_QueryArguments" &&
      length(rule.statement[0].and_statement[0].statement) == 3 &&
      alltrue([
        for i, method in ["GET", "POST"] : one([
          for match in rule.statement[0].and_statement[0].statement[i + 1].not_statement[0].statement[0].and_statement :
          match.statement[0].byte_match_statement[0].search_string == method &&
          length(match.statement[0].byte_match_statement[0].field_to_match[0].method) == 1 &&
          length(match.statement[1].regex_match_statement[0].field_to_match[0].uri_path) == 1 &&
          match.statement[1].regex_match_statement[0].regex_string == local.oauth_routes[method] &&
          toset([for item in slice(match.statement, 2, length(match.statement)) : item.regex_match_statement[0].regex_string
            if length(item.regex_match_statement[0].field_to_match[0].query_string) == 1
          ]) == toset(local.oauth_continuation)
        ])
      ]) if rule.name == "BlockMetadataQuery"
    ])
    error_message = "Both web routes must retain the block except on a complete continuation."
  }

  assert {
    condition = alltrue([
      for path in ["/login", "/en-US/login", "/de-DE/login", "/oauth/consent", "/en-US/oauth/consent", "/de-DE/oauth/consent"] :
      can(regex(local.oauth_routes.GET, path)) &&
      can(regex(local.oauth_routes.POST, path)) == contains(["/en-US/oauth/consent", "/de-DE/oauth/consent"], path)
      ]) && alltrue(flatten([
        for path in ["/", "/platform", "/login/other", "/en-US/oauth/consent/extra", "/api/v1/auth/oauth2/authorize"] :
        [for pattern in local.oauth_routes : !can(regex(pattern, path))]
    ]))
    error_message = "Allow the locale redirect, the login and consent pages, and the localized consent action only."
  }
}

run "signed_message_formats" {
  command = plan
  variables {
    oauth_loopback_api_domain = "api.dev.example.org"
  }

  assert {
    condition = alltrue([
      for query in [
        for prompt in [false, true] : join("&", concat([
          "response_type=code",
          "redirect_uri=http%3A%2F%2F${prompt ? "localhost%3A43210%2F" : "127.0.0.1%3A43210%2Fmcp%2Foauth%2Fcallback"}",
          "scope=openjii%3Aread+offline_access", "state=example-1",
          "client_id=https%3A%2F%2Fclient.example%2Fclient.json",
          ], prompt ? ["prompt=consent"] : [], [
          "code_challenge=${format("%043d", 1)}", "code_challenge_method=S256",
          "resource=https%3A%2F%2Fapi.dev.example.org%2Fmcp", "exp=1800000600", "ba_iat=1800000000000",
          "ba_param=ba_iat", "ba_param=ba_param", "ba_param=client_id", "ba_param=code_challenge",
          "ba_param=code_challenge_method", "ba_param=exp",
          ], prompt ? ["ba_param=prompt"] : [], [
          "ba_param=redirect_uri", "ba_param=resource", "ba_param=response_type", "ba_param=scope", "ba_param=state",
          "sig=%2B${format("%041d", 2)}%2F%3D"
        ]))
      ] :
      alltrue([for pattern in local.oauth_continuation : length(pattern) <= 200 && can(regex(pattern, query))]) &&
      alltrue(flatten([
        for path, patterns in local.oauth_json_patterns : [
          for field in ["\"client_id\":\"https://client.example/client.json\"", "\"accept\":true", "\"accept\":false"] :
          alltrue([for pattern in patterns : length(pattern) <= 200]) &&
          alltrue([for pattern in patterns : can(regex(pattern, "{${field},\"oauth_query\":\"${query}\"}"))]) ==
          (endswith(path, "/consent") == startswith(field, "\"accept\""))
        ]
      ])) &&
      alltrue([
        for bad in [
          "{\"accept\":true,\"oauth_query\":\"${query}\",\"scope\":\"other\"}",
          "{\"accept\":true,\"oauth_query\":\"${replace(query, "sig=", "missing=")}\"}",
          "{\"accept\":true,\"oauth_query\":\"${replace(query, "43210%2F", "43210%3F")}\"}",
          "{\"accept\":true,\"oauth_query\":\"${replace(query, "api.dev.example.org", "api.example.org")}\"}",
          "{\"client_id\":\"http://client.example/client.json\",\"oauth_query\":\"${query}\"}",
        ] : !anytrue([for patterns in values(local.oauth_body_patterns) : alltrue([for pattern in patterns : can(regex(pattern, bad))])])
      ]) &&
      alltrue([
        for invalid in [
          replace(query, "sig=", "other="),
          replace(query, "ba_param=redirect_uri&", ""),
          replace(query, "state=example-1", "state=a&extra=b"),
          replace(query, "43210", "0"),
          replace(query, "43210%2F", "43210%3F"),
          replace(query, "/127\\.0\\.0\\.1|localhost/", "other.example"),
          replace(query, "api.dev.example.org", "api.example.org"),
          replace(query, "S256", "plain"),
          "${query}&extra=value",
        ] : !alltrue([for pattern in local.oauth_continuation : can(regex(pattern, invalid))])
      ])
    ])
    error_message = "Require the complete signed continuation in the web query and in each matching backend JSON envelope."
  }
}

run "registered_client_consent" {
  command = plan
  variables {
    oauth_loopback_api_domain = "api.dev.example.org"
  }

  assert {
    condition = alltrue([
      for query in [join("&", [
        "response_type=code", "redirect_uri=http%3A%2F%2F127.0.0.1%3A43210%2Fcallback",
        "scope=openjii%3Aread+openjii%3Aapi%3Aread+openjii%3Awrite+openjii%3Aapi%3Awrite", "state=example-1",
        "client_id=0b3f53ff-6553-4ba7-8fd8-582e4955f5e1", "prompt=consent",
        "code_challenge=${format("%043d", 3)}", "code_challenge_method=S256",
        "resource=https%3A%2F%2Fapi.dev.example.org%2Fmcp", "exp=1800000600", "ba_iat=1800000000000",
        "ba_param=ba_iat", "ba_param=ba_param", "ba_param=client_id", "ba_param=code_challenge",
        "ba_param=code_challenge_method", "ba_param=exp", "ba_param=prompt", "ba_param=redirect_uri",
        "ba_param=resource", "ba_param=response_type", "ba_param=scope", "ba_param=state",
        "sig=%2B${format("%041d", 2)}%2F%3D"
      ])] :
      alltrue([for pattern in local.oauth_continuation : length(pattern) <= 200 && can(regex(pattern, query))]) &&
      alltrue([for pattern in local.oauth_json_patterns["/api/v1/auth/oauth2/public-client-prelogin"] :
        length(pattern) <= 200 && can(regex(pattern, "{\"client_id\":\"0b3f53ff-6553-4ba7-8fd8-582e4955f5e1\",\"oauth_query\":\"${query}\"}"))
      ]) &&
      alltrue(flatten([
        for accept in [true, false] : [
          for scope in ["openjii:read", "openjii:read openjii:api:read", "openjii:read openjii:api:read openjii:write openjii:api:write"] :
          alltrue([for pattern in local.oauth_json_patterns["/api/v1/auth/oauth2/consent"] :
            length(pattern) <= 200 && can(regex(pattern, "{\"accept\":${accept},\"oauth_query\":\"${query}\",\"scope\":\"${scope}\"}"))
          ])
        ]
      ])) &&
      alltrue([
        for invalid in [
          "{\"accept\":true,\"oauth_query\":\"${query}\",\"scope\":\"other\"}",
          "{\"accept\":true,\"oauth_query\":\"${query}\",\"scope\":\"openjii:readopenjii:write\"}",
          "{\"accept\":true,\"oauth_query\":\"${query}\",\"scope\":\"openjii:read\",\"extra\":true}",
          "{\"client_id\":\"0b3f53ff-6553-4ba7-8fd8-582e4955f5e1\",\"oauth_query\":\"${query}\",\"scope\":\"openjii:read\"}",
        ] : !anytrue([for patterns in values(local.oauth_json_patterns) : alltrue([for pattern in patterns : can(regex(pattern, invalid))])])
      ])
    ])
    error_message = "Recognize a registered client and the optional scope selection on consent only."
  }
}

run "desktop_authorization_code_exchange" {
  command = plan
  variables {
    oauth_loopback_api_domain = "api.dev.example.org"
  }

  assert {
    condition = alltrue([
      for form in [
        join("&", [
          "grant_type=authorization_code", "code=0123456789abcdef0123456789abcdef", "code_verifier=${format("%043d", 1)}",
          "client_id=https%3A%2F%2Fclient.example%2Fclient.json", "redirect_uri=http%3A%2F%2F127.0.0.1%3A43210%2Fcallback",
          "resource=https%3A%2F%2Fapi.dev.example.org%2Fmcp",
        ]),
        join("&", [
          "grant_type=authorization_code", "code=0123456789abcdef0123456789abcdef", "code_verifier=${format("%042d", 2)}%7E",
          "redirect_uri=http%3A%2F%2Flocalhost%3A43210%2F", "resource=https%3A%2F%2Fapi.dev.example.org%2Fmcp",
          "client_id=https%3A%2F%2Fclient.example%2Fclient.json",
        ]),
        join("&", [
          "grant_type=authorization_code", "code=0123456789abcdef0123456789abcdef", "code_verifier=${format("%043d", 3)}",
          "client_id=0b3f53ff-6553-4ba7-8fd8-582e4955f5e1", "redirect_uri=http%3A%2F%2F127.0.0.1%3A43210%2Fmcp%2Foauth%2Fcallback",
          "resource=https%3A%2F%2Fapi.dev.example.org%2Fmcp",
        ]),
      ] :
      contains(keys(local.oauth_body_patterns), "/api/v1/auth/oauth2/token") &&
      alltrue([
        for path, patterns in local.oauth_body_patterns :
        alltrue([for pattern in patterns : length(pattern) <= 200 && can(regex(pattern, form))]) == (path == "/api/v1/auth/oauth2/token")
      ]) &&
      alltrue([
        for invalid in [
          replace(form, "authorization_code", "refresh_token"),
          replace(form, "0123456789abcdef", "short"),
          replace(form, "/code_verifier=[^&]+/", "code_verifier=${format("%041d", 2)}%7E"),
          replace(form, "/code_verifier=[^&]+/", "code_verifier=${format("%0128d", 2)}%7E"),
          replace(form, "/code_verifier=[^&]+/", "code_verifier=${format("%042d", 2)}%2F"),
          replace(form, "redirect_uri=", "redirect_uri=other&redirect_uri="),
          replace(form, "/127\\.0\\.0\\.1|localhost/", "other.example"),
          replace(form, "43210", "65536"),
          replace(form, "43210%2F", "43210%3F"),
          replace(form, "/client_id=[^&]+/", "client_id=http%3A%2F%2Fclient.example%2Fclient.json"),
          replace(form, "/client_id=[^&]+/", "client_id=0b3f53ff-6553-4ba7-8fd8-582e4955f5e10"),
          replace(form, "api.dev.example.org", "api.example.org"),
          replace(form, "resource=", "extra="),
          "extra=1&${form}", "${form}&scope=openjii%3Aread", "${form}&",
        ] : !anytrue([for patterns in values(local.oauth_body_patterns) : alltrue([for pattern in patterns : can(regex(pattern, invalid))])])
      ])
    ])
    error_message = "Only a complete six-field desktop PKCE exchange for this MCP resource may match the token form."
  }
}
