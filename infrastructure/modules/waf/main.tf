provider "aws" {
  alias  = "us_east_1"
  region = "us-east-1"
}

# Pre-compute scope-down data so both managed rule groups share identical logic.
# The list is non-empty only when managed_rules_excluded_paths is set, driving
# the dynamic "scope_down_statement" for_each in each rule.
locals {
  managed_rules_scope_down_statement = length(var.managed_rules_excluded_paths) > 0 ? [{
    single_path = length(var.managed_rules_excluded_paths) == 1 ? [var.managed_rules_excluded_paths[0]] : []
    multi_paths = length(var.managed_rules_excluded_paths) >= 2 ? var.managed_rules_excluded_paths : []
  }] : []

  # A read too long for a URL goes by POST. The provider nests a rate rule's scope-down too shallowly
  # to pair each method with its own paths, so read_rate_limit.path_regex must name no write route.
  read_methods_regex = "^(?:GET|POST)$"
  mcp_rate_header    = "authorization"
}

# Web Application Firewall (WAF) v2 for comprehensive application-layer protection
# WAF inspects HTTP/HTTPS requests before they reach the ALB
# Provides protection against common web exploits and application-layer attacks
resource "aws_wafv2_web_acl" "main" {
  provider    = aws.us_east_1
  name        = "${var.service_name}-waf-${var.environment}"
  description = "WAF for ${var.service_name} CloudFront Distribution"
  scope       = "CLOUDFRONT"

  # Default action when no rules match - allows legitimate traffic through
  # Consider changing to "block" for high-security environments with comprehensive rules
  default_action {
    allow {}
  }

  dynamic "data_protection_config" {
    for_each = length(var.protected_request_headers) > 0 ? [var.protected_request_headers] : []
    content {
      data_protection {
        action                     = "SUBSTITUTION"
        exclude_rate_based_details = false
        exclude_rule_match_details = false

        field {
          field_type = "SINGLE_HEADER"
          field_keys = sort(distinct(data_protection_config.value))
        }
      }
    }
  }

  lifecycle {
    precondition {
      condition     = !var.allow_agents || contains(["backend", "opennext"], var.service_name)
      error_message = "Agent routes are defined only on the backend and OpenNext ACLs."
    }
    precondition {
      condition     = !var.enable_mcp_rate_limit || contains(var.protected_request_headers, local.mcp_rate_header)
      error_message = "The MCP rate limit requires data protection for the authorization header."
    }
    # On the 2026-07-28 MCP revision this header repeats the address a resource read asks for.
    precondition {
      condition     = !var.enable_mcp_rate_limit || contains(var.protected_request_headers, "mcp-name")
      error_message = "An ACL in front of the MCP endpoint requires data protection for the mcp-name header."
    }
  }

  # Rule to block requests for sensitive paths like .git
  rule {
    name     = "BlockSensitivePaths"
    priority = 0 # Highest priority to block these requests first

    action {
      block {}
    }

    statement {
      byte_match_statement {
        search_string         = "/.git"
        positional_constraint = "STARTS_WITH"
        field_to_match {
          uri_path {}
        }
        text_transformation {
          priority = 0
          type     = "NONE"
        }
      }
    }

    visibility_config {
      cloudwatch_metrics_enabled = true
      metric_name                = "BlockSensitivePathsMetric"
      sampled_requests_enabled   = true
    }
  }

  # AWS Managed Core Rule Set - protects against OWASP Top 10 vulnerabilities
  # Includes protection against: SQL injection, XSS, path traversal, etc.
  # Maintained and updated by AWS security team - reduces management overhead
  rule {
    name     = "AWSManagedRulesCommonRuleSet"
    priority = 1

    # override_action "none" means apply all rules in the group as-is
    # Use "count" for monitoring mode without blocking
    override_action {
      none {}
    }

    statement {
      managed_rule_group_statement {
        name        = "AWSManagedRulesCommonRuleSet"
        vendor_name = "AWS"

        # Exclude body size restriction rule for configured large body bypass routes
        dynamic "rule_action_override" {
          for_each = length(var.large_body_bypass_routes) > 0 ? [1] : []
          content {
            action_to_use {
              count {}
            }
            name = "SizeRestrictions_BODY"
          }
        }

        dynamic "rule_action_override" {
          for_each = var.count_generic_rfi_query_and_body ? ["GenericRFI_QUERYARGUMENTS", "GenericRFI_BODY"] : []
          content {
            action_to_use {
              count {}
            }
            name = rule_action_override.value
          }
        }

        # Matching label rules immediately restore the blocks outside the agent paths.
        dynamic "rule_action_override" {
          for_each = local.agent_guards
          content {
            name = rule_action_override.value.managed
            action_to_use {
              count {}
            }
          }
        }

        # BlockNoUserAgentRule decides on this rule's label instead
        dynamic "rule_action_override" {
          for_each = var.allow_page_regeneration ? [1] : []
          content {
            action_to_use {
              count {}
            }
            name = "NoUserAgent_HEADER"
          }
        }

        # BlockScriptBodyRule decides on this rule's label instead
        dynamic "rule_action_override" {
          for_each = length(var.file_upload_routes) > 0 ? [1] : []
          content {
            action_to_use {
              count {}
            }
            name = "CrossSiteScripting_BODY"
          }
        }

        # Exclude configured paths from this rule group entirely via scope-down.
        # Uses local.managed_rules_scope_down_statement so both managed rule groups
        # share identical scope-down logic without duplication.
        dynamic "scope_down_statement" {
          for_each = local.managed_rules_scope_down_statement
          content {
            not_statement {
              statement {
                dynamic "byte_match_statement" {
                  for_each = scope_down_statement.value.single_path
                  content {
                    search_string         = byte_match_statement.value
                    positional_constraint = "STARTS_WITH"
                    field_to_match {
                      uri_path {}
                    }
                    text_transformation {
                      priority = 0
                      type     = "LOWERCASE"
                    }
                  }
                }

                dynamic "or_statement" {
                  for_each = length(scope_down_statement.value.multi_paths) >= 2 ? [1] : []
                  content {
                    dynamic "statement" {
                      for_each = scope_down_statement.value.multi_paths
                      content {
                        byte_match_statement {
                          search_string         = statement.value
                          positional_constraint = "STARTS_WITH"
                          field_to_match {
                            uri_path {}
                          }
                          text_transformation {
                            priority = 0
                            type     = "LOWERCASE"
                          }
                        }
                      }
                    }
                  }
                }
              }
            }
          }
        }
      }
    }

    # CloudWatch metrics for monitoring WAF effectiveness and false positives
    visibility_config {
      cloudwatch_metrics_enabled = true
      metric_name                = "CommonRuleSetMetric"
      sampled_requests_enabled   = true # Logs sample of blocked/allowed requests
    }
  }

  dynamic "rule" {
    for_each = var.allow_agents ? [1] : []
    content {
      name     = "BlockMetadataAddress"
      priority = 2

      action {
        block {}
      }

      statement {
        and_statement {
          statement {
            or_statement {
              statement {
                label_match_statement {
                  scope = "LABEL"
                  key   = "awswaf:managed:aws:core-rule-set:EC2MetaDataSSRF_QueryArguments"
                }
              }
              statement {
                label_match_statement {
                  scope = "LABEL"
                  key   = "awswaf:managed:aws:core-rule-set:EC2MetaDataSSRF_Body"
                }
              }
            }
          }
          statement {
            or_statement {
              statement {
                regex_match_statement {
                  regex_string = local.metadata_address
                  field_to_match {
                    query_string {}
                  }
                  text_transformation {
                    priority = 0
                    type     = "URL_DECODE"
                  }
                  text_transformation {
                    priority = 1
                    type     = "URL_DECODE"
                  }
                  text_transformation {
                    priority = 2
                    type     = "LOWERCASE"
                  }
                }
              }
              statement {
                regex_match_statement {
                  regex_string = local.metadata_address
                  field_to_match {
                    body {
                      oversize_handling = "CONTINUE"
                    }
                  }
                  text_transformation {
                    priority = 0
                    type     = "URL_DECODE"
                  }
                  text_transformation {
                    priority = 1
                    type     = "URL_DECODE"
                  }
                  text_transformation {
                    priority = 2
                    type     = "LOWERCASE"
                  }
                }
              }
            }
          }
        }
      }

      visibility_config {
        cloudwatch_metrics_enabled = true
        metric_name                = "BlockMetadataAddressMetric"
        sampled_requests_enabled   = false
      }
    }
  }

  dynamic "rule" {
    for_each = local.agent_guards
    iterator = guard
    content {
      name     = guard.key
      priority = guard.value.priority

      action {
        block {}
      }

      statement {
        and_statement {
          statement {
            label_match_statement {
              scope = "LABEL"
              key   = "awswaf:managed:aws:core-rule-set:${guard.value.label}"
            }
          }
          statement {
            not_statement {
              statement {
                regex_match_statement {
                  regex_string = guard.value.paths
                  field_to_match {
                    uri_path {}
                  }
                  text_transformation {
                    priority = 0
                    type     = "NONE"
                  }
                }
              }
            }
          }
        }
      }

      visibility_config {
        cloudwatch_metrics_enabled = true
        metric_name                = "${guard.key}Metric"
        sampled_requests_enabled   = false
      }
    }
  }

  # Compressed file bytes can hold `</`, which CrossSiteScripting_BODY reads as a script, so it only
  # counts on the routes that take files. This rule blocks on its label everywhere else, so it runs
  # after the core rule set writes it and before AllowLargeBodyRule, whose allow ends evaluation.
  # Where agents are allowed it replaces their BlockScriptBody guard and accepts that guard's paths.
  dynamic "rule" {
    for_each = length(var.file_upload_routes) > 0 ? [1] : []
    content {
      name     = "BlockScriptBodyRule"
      priority = 1 + local.priority_shift

      action {
        block {}
      }

      statement {
        and_statement {
          statement {
            label_match_statement {
              scope = "LABEL"
              key   = "awswaf:managed:aws:core-rule-set:CrossSiteScripting_Body"
            }
          }

          dynamic "statement" {
            for_each = local.agent_script_paths
            iterator = path
            content {
              not_statement {
                statement {
                  regex_match_statement {
                    regex_string = path.value
                    field_to_match {
                      uri_path {}
                    }
                    text_transformation {
                      priority = 0
                      type     = "NONE"
                    }
                  }
                }
              }
            }
          }

          dynamic "statement" {
            for_each = var.file_upload_routes
            iterator = route
            content {
              not_statement {
                statement {
                  and_statement {
                    statement {
                      byte_match_statement {
                        search_string         = route.value.method
                        positional_constraint = "EXACTLY"
                        field_to_match {
                          method {}
                        }
                        text_transformation {
                          priority = 0
                          type     = "NONE"
                        }
                      }
                    }

                    statement {
                      regex_match_statement {
                        regex_string = route.value.path_regex
                        field_to_match {
                          uri_path {}
                        }
                        text_transformation {
                          priority = 0
                          type     = "NONE"
                        }
                      }
                    }
                  }
                }
              }
            }
          }
        }
      }

      visibility_config {
        cloudwatch_metrics_enabled = true
        metric_name                = "BlockScriptBodyRuleMetric"
        sampled_requests_enabled   = false
      }
    }
  }

  # AWS Managed Known Bad Inputs Rule Set - blocks requests with malicious patterns
  # Protects against known malicious inputs, exploit attempts, and vulnerability scanners
  # Complements the Core Rule Set with additional threat intelligence
  rule {
    name     = "AWSManagedRulesKnownBadInputsRuleSet"
    priority = 2 + local.priority_shift

    override_action {
      none {}
    }

    statement {
      managed_rule_group_statement {
        name        = "AWSManagedRulesKnownBadInputsRuleSet"
        vendor_name = "AWS"

        # Exclude configured paths from this rule group entirely via scope-down.
        # Uses local.managed_rules_scope_down_statement so both managed rule groups
        # share identical scope-down logic without duplication.
        dynamic "scope_down_statement" {
          for_each = local.managed_rules_scope_down_statement
          content {
            not_statement {
              statement {
                dynamic "byte_match_statement" {
                  for_each = scope_down_statement.value.single_path
                  content {
                    search_string         = byte_match_statement.value
                    positional_constraint = "STARTS_WITH"
                    field_to_match {
                      uri_path {}
                    }
                    text_transformation {
                      priority = 0
                      type     = "LOWERCASE"
                    }
                  }
                }

                dynamic "or_statement" {
                  for_each = length(scope_down_statement.value.multi_paths) >= 2 ? [1] : []
                  content {
                    dynamic "statement" {
                      for_each = scope_down_statement.value.multi_paths
                      content {
                        byte_match_statement {
                          search_string         = statement.value
                          positional_constraint = "STARTS_WITH"
                          field_to_match {
                            uri_path {}
                          }
                          text_transformation {
                            priority = 0
                            type     = "LOWERCASE"
                          }
                        }
                      }
                    }
                  }
                }
              }
            }
          }
        }
      }
    }

    visibility_config {
      cloudwatch_metrics_enabled = true
      metric_name                = "KnownBadInputsRuleSetMetric"
      sampled_requests_enabled   = true
    }
  }

  # AWS Managed Bot Control Rule Set - detects and manages bot traffic
  # Provides protection against scrapers, crawlers, and automated tools
  # Note: This adds cost (~$10/month + $1/million requests for common level)
  # Only created when enable_bot_control is true
  dynamic "rule" {
    for_each = var.enable_bot_control ? [1] : []
    content {
      name     = "AWSManagedRulesBotControlRuleSet"
      priority = 3 + local.priority_shift # After known bad inputs, before geo-blocking

      override_action {
        count {} # Monitor bot traffic without blocking to start - adjust based on observed traffic and false positives
      }

      statement {
        managed_rule_group_statement {
          name        = "AWSManagedRulesBotControlRuleSet"
          vendor_name = "AWS"

          managed_rule_group_configs {
            aws_managed_rules_bot_control_rule_set {
              inspection_level = var.bot_control_inspection_level
            }
          }
        }
      }

      visibility_config {
        cloudwatch_metrics_enabled = true
        metric_name                = "BotControlRuleSetMetric"
        sampled_requests_enabled   = true
      }
    }
  }

  # Keyed on the source address, which at CloudFront is the viewer's. Not X-Forwarded-For: CloudFront
  # adds it only towards the origin, WAF skips a forwarded-IP rule for a request without it, and a
  # client can send its own.
  rule {
    name     = "RateLimitRule"
    priority = 4 + local.priority_shift

    action {
      dynamic "block" {
        for_each = var.rate_limit_action == "block" ? [1] : []
        content {}
      }

      dynamic "count" {
        for_each = var.rate_limit_action == "count" ? [1] : []
        content {}
      }
    }

    statement {
      rate_based_statement {
        limit              = var.rate_limit # Requests per 5-minute window per IP
        aggregate_key_type = "IP"

        # The reads read_rate_limit names are counted by ReadRateLimitRule instead.
        dynamic "scope_down_statement" {
          for_each = var.read_rate_limit == null ? [] : [var.read_rate_limit]
          content {
            not_statement {
              statement {
                and_statement {
                  statement {
                    regex_match_statement {
                      regex_string = local.read_methods_regex
                      field_to_match {
                        method {}
                      }
                      text_transformation {
                        priority = 0
                        type     = "NONE"
                      }
                    }
                  }

                  statement {
                    regex_match_statement {
                      regex_string = scope_down_statement.value.path_regex
                      field_to_match {
                        uri_path {}
                      }
                      text_transformation {
                        priority = 0
                        type     = "NONE"
                      }
                    }
                  }
                }
              }
            }
          }
        }
      }
    }

    visibility_config {
      cloudwatch_metrics_enabled = true
      metric_name                = "RateLimitRuleMetric"
      sampled_requests_enabled   = true
    }
  }

  # The reads RateLimitRule leaves out, under their own higher limit. Each rate rule acts only on the
  # requests in its scope, so the two never overlap. The allow rule before it takes only the
  # large-body routes, none of them these reads.
  dynamic "rule" {
    for_each = var.read_rate_limit == null ? [] : [var.read_rate_limit]
    content {
      name     = "ReadRateLimitRule"
      priority = 8 + local.priority_shift

      action {
        dynamic "block" {
          for_each = var.rate_limit_action == "block" ? [1] : []
          content {}
        }

        dynamic "count" {
          for_each = var.rate_limit_action == "count" ? [1] : []
          content {}
        }
      }

      statement {
        rate_based_statement {
          limit              = rule.value.limit
          aggregate_key_type = "IP"

          scope_down_statement {
            and_statement {
              statement {
                regex_match_statement {
                  regex_string = local.read_methods_regex
                  field_to_match {
                    method {}
                  }
                  text_transformation {
                    priority = 0
                    type     = "NONE"
                  }
                }
              }

              statement {
                regex_match_statement {
                  regex_string = rule.value.path_regex
                  field_to_match {
                    uri_path {}
                  }
                  text_transformation {
                    priority = 0
                    type     = "NONE"
                  }
                }
              }
            }
          }
        }
      }

      visibility_config {
        cloudwatch_metrics_enabled = true
        metric_name                = "ReadRateLimitRuleMetric"
        sampled_requests_enabled   = true
      }
    }
  }

  dynamic "rule" {
    for_each = var.enable_mcp_rate_limit ? {
      McpIpRateLimitRule = {
        priority           = 9 + local.priority_shift
        limit              = var.mcp_ip_rate_limit
        aggregate_key_type = "IP"
      }
      McpRateLimitRule = {
        priority           = 10 + local.priority_shift
        limit              = var.mcp_rate_limit
        aggregate_key_type = "CUSTOM_KEYS"
      }
    } : {}
    content {
      name     = rule.key
      priority = rule.value.priority

      action {
        block {}
      }

      statement {
        rate_based_statement {
          limit                 = rule.value.limit
          evaluation_window_sec = 60
          aggregate_key_type    = rule.value.aggregate_key_type

          dynamic "custom_key" {
            for_each = rule.value.aggregate_key_type == "CUSTOM_KEYS" ? [local.mcp_rate_header] : []
            content {
              header {
                name = custom_key.value
                text_transformation {
                  priority = 0
                  type     = "LOWERCASE"
                }
              }
            }
          }

          scope_down_statement {
            and_statement {
              statement {
                byte_match_statement {
                  search_string         = "POST"
                  positional_constraint = "EXACTLY"
                  field_to_match {
                    method {}
                  }
                  text_transformation {
                    priority = 0
                    type     = "NONE"
                  }
                }
              }

              statement {
                byte_match_statement {
                  search_string         = "/mcp"
                  positional_constraint = "EXACTLY"
                  field_to_match {
                    uri_path {}
                  }
                  text_transformation {
                    priority = 0
                    type     = "NONE"
                  }
                }
              }
            }
          }
        }
      }

      visibility_config {
        cloudwatch_metrics_enabled = true
        metric_name                = "${rule.key}Metric"
        sampled_requests_enabled   = true
      }
    }
  }

  # Geographic blocking - optional security measure
  # Useful for compliance requirements or reducing attack surface
  # Only creates the rule if blocked_countries list is provided
  dynamic "rule" {
    for_each = length(var.blocked_countries) > 0 ? [1] : []
    content {
      name     = "GeoBlockRule"
      priority = 5 + local.priority_shift

      action {
        block {}
      }

      statement {
        geo_match_statement {
          country_codes = var.blocked_countries # ISO 3166-1 alpha-2 country codes
        }
      }

      visibility_config {
        cloudwatch_metrics_enabled = true
        metric_name                = "GeoBlockRuleMetric"
        sampled_requests_enabled   = true
      }
    }
  }

  # OpenNext regenerates a page with a HEAD request that carries Next's revalidation header and no
  # User-Agent. Every other request the core rule set labels for a missing User-Agent is blocked.
  # The header's value, the build's preview id, cannot be known here, so any value passes; Next
  # ignores a wrong one, and a client could pass the user-agent rule by sending one anyway.
  dynamic "rule" {
    for_each = var.allow_page_regeneration ? [1] : []
    content {
      name     = "BlockNoUserAgentRule"
      priority = 7 + local.priority_shift

      action {
        block {}
      }

      statement {
        and_statement {
          statement {
            label_match_statement {
              scope = "LABEL"
              key   = "awswaf:managed:aws:core-rule-set:NoUserAgent_Header"
            }
          }

          statement {
            not_statement {
              statement {
                and_statement {
                  statement {
                    byte_match_statement {
                      search_string         = "HEAD"
                      positional_constraint = "EXACTLY"
                      field_to_match {
                        method {}
                      }
                      text_transformation {
                        priority = 0
                        type     = "NONE"
                      }
                    }
                  }

                  statement {
                    size_constraint_statement {
                      field_to_match {
                        single_header {
                          name = "x-prerender-revalidate"
                        }
                      }
                      comparison_operator = "GT"
                      size                = 0
                      text_transformation {
                        priority = 0
                        type     = "NONE"
                      }
                    }
                  }
                }
              }
            }
          }
        }
      }

      visibility_config {
        cloudwatch_metrics_enabled = true
        metric_name                = "BlockNoUserAgentRuleMetric"
        sampled_requests_enabled   = true
      }
    }
  }

  # Allow rule for large body bypass routes - runs AFTER all security checks
  # Only allows large body requests if they pass all other security rules first
  dynamic "rule" {
    for_each = length(var.large_body_bypass_routes) > 0 ? [1] : []
    content {
      name     = "AllowLargeBodyRule"
      priority = 6 + local.priority_shift # Run after all security checks including geographic blocking

      action {
        allow {}
      }

      statement {
        and_statement {
          # First condition: Body size is over 8KB (8192 bytes)
          statement {
            size_constraint_statement {
              field_to_match {
                body {
                  oversize_handling = "CONTINUE"
                }
              }
              comparison_operator = "GT"
              size                = 8192
              text_transformation {
                priority = 0
                type     = "NONE"
              }
            }
          }

          # Second condition: Body size is under configured maximum
          statement {
            size_constraint_statement {
              field_to_match {
                body {
                  oversize_handling = "CONTINUE"
                }
              }
              comparison_operator = "LT"
              size                = var.large_body_max_size
              text_transformation {
                priority = 0
                type     = "NONE"
              }
            }
          }

          # Single route case: flatten method + URI match into the outer and_statement
          dynamic "statement" {
            for_each = length(var.large_body_bypass_routes) == 1 ? [var.large_body_bypass_routes[0]] : []
            content {
              byte_match_statement {
                search_string         = statement.value.method
                positional_constraint = "EXACTLY"
                field_to_match {
                  method {}
                }
                text_transformation {
                  priority = 0
                  type     = "NONE"
                }
              }
            }
          }

          dynamic "statement" {
            for_each = length(var.large_body_bypass_routes) == 1 ? [var.large_body_bypass_routes[0]] : []
            content {
              byte_match_statement {
                search_string         = statement.value.search_string
                positional_constraint = statement.value.positional_constraint
                field_to_match {
                  uri_path {}
                }
                text_transformation {
                  priority = 0
                  type     = "LOWERCASE"
                }
              }
            }
          }

          # Multiple routes case: use or_statement wrapping and_statements
          dynamic "statement" {
            for_each = length(var.large_body_bypass_routes) >= 2 ? [1] : []
            content {
              or_statement {
                dynamic "statement" {
                  for_each = var.large_body_bypass_routes
                  content {
                    and_statement {
                      statement {
                        byte_match_statement {
                          search_string         = statement.value.method
                          positional_constraint = "EXACTLY"
                          field_to_match {
                            method {}
                          }
                          text_transformation {
                            priority = 0
                            type     = "NONE"
                          }
                        }
                      }
                      statement {
                        byte_match_statement {
                          search_string         = statement.value.search_string
                          positional_constraint = statement.value.positional_constraint
                          field_to_match {
                            uri_path {}
                          }
                          text_transformation {
                            priority = 0
                            type     = "LOWERCASE"
                          }
                        }
                      }
                    }
                  }
                }
              }
            }
          }
        }
      }

      visibility_config {
        cloudwatch_metrics_enabled = true
        metric_name                = "AllowLargeBodyRuleMetric"
        sampled_requests_enabled   = true
      }
    }
  }

  tags = merge(
    {
      Name        = "${var.service_name}-waf-${var.environment}"
      Environment = var.environment
      Service     = var.service_name
    },
    var.tags
  )

  # Global visibility configuration for the entire WAF
  # Enables monitoring and analysis of all WAF activity
  visibility_config {
    cloudwatch_metrics_enabled = true
    metric_name                = "${var.service_name}WAF${var.environment}" # Consider adding "CloudFront" to metric name for clarity
    sampled_requests_enabled   = true
  }
}

# CloudWatch Log Group for WAF request logging
# Stores detailed logs of blocked/allowed requests for analysis and troubleshooting
# Retention period balances storage costs with compliance/debugging needs
resource "aws_cloudwatch_log_group" "waf_logs" {
  provider = aws.us_east_1 # Ensure log group is in us-east-1 for CloudFront WAF
  # AWS requires log group names for WAF to begin with "aws-waf-logs-"
  # https://docs.aws.amazon.com/waf/latest/developerguide/logging-cw-logs.html#logging-cw-logs-naming
  name              = "aws-waf-logs-${var.service_name}-${var.environment}"
  retention_in_days = var.log_retention_days

  tags = merge(
    {
      Name        = "aws-waf-logs-${var.service_name}-${var.environment}"
      Environment = var.environment
      Service     = var.service_name
    },
    var.tags
  )
}

# WAF Logging Configuration - enables detailed request logging
# Logs all requests processed by WAF including blocked and allowed traffic
# Essential for security analysis, false positive identification, and compliance
resource "aws_wafv2_web_acl_logging_configuration" "main" {
  provider     = aws.us_east_1
  resource_arn = aws_wafv2_web_acl.main.arn
  # Use the ARN of our correctly named CloudWatch log group (with aws-waf-logs- prefix)
  log_destination_configs = [aws_cloudwatch_log_group.waf_logs.arn]

  # Redact sensitive headers from logs to comply with security/privacy requirements
  # Authorization header contains tokens/credentials
  redacted_fields {
    single_header {
      name = "authorization"
    }
  }

  # Cookie header may contain session tokens and personal data
  redacted_fields {
    single_header {
      name = "cookie"
    }
  }

  # Next's revalidation header carries the build's preview id, which also unlocks draft content
  redacted_fields {
    single_header {
      name = "x-prerender-revalidate"
    }
  }
}
