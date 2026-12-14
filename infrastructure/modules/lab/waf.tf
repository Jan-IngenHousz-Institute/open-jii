variable "waf_managed_rules_mode" {
  description = "Count until real OAuth and CSV traffic has been checked; block requires a separate reviewed PR."
  type        = string
  default     = "count"
  validation {
    condition     = contains(["count", "block"], var.waf_managed_rules_mode)
    error_message = "Managed WAF mode must be count or block."
  }
}
locals {
  # CloudFront selects the behaviour after normalization but sends the original path to the origin.
  ingest_transforms = ["NONE", "NORMALIZE_PATH"]
  ingest_path       = "/ingest/"
}

resource "aws_wafv2_web_acl" "app" {
  provider = aws.edge
  name     = local.name
  scope    = "CLOUDFRONT"
  default_action {
    allow {}
  }
  custom_response_body {
    key          = "rate-limit"
    content_type = "APPLICATION_JSON"
    content      = jsonencode({ message = "Too many requests. Please try again later." })
  }
  visibility_config {
    cloudwatch_metrics_enabled = true
    # Callback queries carry codes/state; do not retain sampled requests.
    sampled_requests_enabled = false
    metric_name              = local.name
  }
  dynamic "rule" {
    for_each = { AWSManagedRulesCommonRuleSet = 10, AWSManagedRulesAmazonIpReputationList = 20 }
    content {
      name     = rule.key
      priority = rule.value
      override_action {
        dynamic "count" {
          for_each = var.waf_managed_rules_mode == "count" ? [1] : []
          content {}
        }
        dynamic "none" {
          for_each = var.waf_managed_rules_mode == "block" ? [1] : []
          content {}
        }
      }
      statement {
        managed_rule_group_statement {
          name        = rule.key
          vendor_name = "AWS"
          dynamic "scope_down_statement" {
            for_each = rule.key == "AWSManagedRulesCommonRuleSet" ? [1] : []
            content {
              not_statement {
                statement {
                  and_statement {
                    dynamic "statement" {
                      for_each = local.ingest_transforms
                      content {
                        byte_match_statement {
                          field_to_match {
                            uri_path {}
                          }
                          positional_constraint = "STARTS_WITH"
                          search_string         = local.ingest_path
                          text_transformation {
                            priority = 0
                            type     = statement.value
                          }
                        }
                      }
                    }
                  }
                }
              }
            }
          }
          # Start RPC imports can legitimately exceed CRS's 8 KiB body limit.
          # Always COUNT this individual rule; enforce the RPC body bound in Start.
          dynamic "rule_action_override" {
            for_each = rule.key == "AWSManagedRulesCommonRuleSet" ? [1] : []
            content {
              name = "SizeRestrictions_BODY"
              action_to_use {
                count {}
              }
            }
          }
        }
      }
      visibility_config {
        cloudwatch_metrics_enabled = true
        sampled_requests_enabled   = false
        metric_name                = "${local.name}-${rule.key}"
      }
    }
  }
  dynamic "rule" {
    for_each = {
      auth-rate   = { priority = 1, limit = 300 }
      public-rate = { priority = 2, limit = 2000 }
      ingest-rate = { priority = 3, limit = 12000 }
    }
    content {
      name     = rule.key
      priority = rule.value.priority
      action {
        block {
          custom_response {
            response_code            = 429
            custom_response_body_key = "rate-limit"
            response_header {
              name  = "Retry-After"
              value = "300"
            }
            response_header {
              name  = "Cache-Control"
              value = "no-store"
            }
          }
        }
      }
      statement {
        rate_based_statement {
          aggregate_key_type    = "IP"
          limit                 = rule.value.limit
          evaluation_window_sec = 300
          scope_down_statement {
            dynamic "not_statement" {
              for_each = rule.key == "public-rate" ? [1] : []
              content {
                statement {
                  and_statement {
                    dynamic "statement" {
                      for_each = local.ingest_transforms
                      content {
                        byte_match_statement {
                          field_to_match {
                            uri_path {}
                          }
                          positional_constraint = "STARTS_WITH"
                          search_string         = local.ingest_path
                          text_transformation {
                            priority = 0
                            type     = statement.value
                          }
                        }
                      }
                    }
                  }
                }
              }
            }
            dynamic "and_statement" {
              for_each = rule.key == "ingest-rate" ? [1] : []
              content {
                dynamic "statement" {
                  for_each = local.ingest_transforms
                  content {
                    byte_match_statement {
                      field_to_match {
                        uri_path {}
                      }
                      positional_constraint = "STARTS_WITH"
                      search_string         = local.ingest_path
                      text_transformation {
                        priority = 0
                        type     = statement.value
                      }
                    }
                  }
                }
              }
            }
            dynamic "byte_match_statement" {
              for_each = rule.key == "auth-rate" ? [1] : []
              content {
                field_to_match {
                  uri_path {}
                }
                positional_constraint = "STARTS_WITH"
                search_string         = "/api/auth/"
                text_transformation {
                  priority = 0
                  type     = "URL_DECODE"
                }
              }
            }
          }
        }
      }
      visibility_config {
        cloudwatch_metrics_enabled = true
        sampled_requests_enabled   = false
        metric_name                = "${local.name}-${rule.key}"
      }
    }
  }
}
resource "aws_cloudwatch_log_group" "waf" {
  provider          = aws.edge
  name              = "aws-waf-logs-${local.name}"
  retention_in_days = 14
  lifecycle { prevent_destroy = true }
}

resource "aws_wafv2_web_acl_logging_configuration" "app" {
  provider                = aws.edge
  resource_arn            = aws_wafv2_web_acl.app.arn
  log_destination_configs = [aws_cloudwatch_log_group.waf.arn]

  redacted_fields {
    query_string {}
  }
  redacted_fields {
    single_header { name = "cookie" }
  }
  redacted_fields {
    single_header { name = "authorization" }
  }
  # Referer can repeat an OAuth callback query; keep that out as well.
  redacted_fields {
    single_header { name = "referer" }
  }

  logging_filter {
    default_behavior = "DROP"
    filter {
      behavior    = "KEEP"
      requirement = "MEETS_ANY"
      condition {
        action_condition { action = "COUNT" }
      }
      condition {
        action_condition { action = "BLOCK" }
      }
    }
  }
}
