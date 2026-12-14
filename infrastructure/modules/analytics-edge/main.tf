variable "project_name" { type = string }
variable "environment" {
  type = string
  validation {
    condition     = contains(["dev", "prod"], var.environment)
    error_message = "Choose the environment whose browser consent is required."
  }
}
variable "deployment" { type = string }
variable "recording_gate" {
  type    = bool
  default = false
}

locals {
  cookies = jsondecode(file("${path.module}/consent.json"))
}

resource "aws_cloudfront_function" "posthog_rewrite" {
  name    = "${var.project_name}-posthog-rewrite"
  runtime = "cloudfront-js-1.0"
  comment = "Strip /ingest prefix for PostHog origin"
  publish = true
  code = templatefile("${path.module}/viewer.js.tftpl", {
    cookie = jsonencode(local.cookies[var.environment])
    gate   = var.recording_gate
  })
}

resource "aws_cloudfront_origin_request_policy" "posthog_passthrough" {
  name    = "${var.project_name}-posthog-passthrough"
  comment = "Forward query strings and content-type to PostHog without Host header"
  headers_config {
    header_behavior = "whitelist"
    headers {
      items = ["content-type", "origin"]
    }
  }
  cookies_config {
    cookie_behavior = "none"
  }
  query_strings_config {
    query_string_behavior = "all"
  }
}

resource "aws_cloudfront_response_headers_policy" "posthog" {
  count = var.recording_gate ? 1 : 0
  name  = "${var.project_name}-${var.deployment}-posthog-response"
  remove_headers_config {
    items { header = "Set-Cookie" }
  }
}

output "analytics_edge" {
  value = {
    recording_gate = var.recording_gate
    viewer_arn     = aws_cloudfront_function.posthog_rewrite.arn
    request_id     = aws_cloudfront_origin_request_policy.posthog_passthrough.id
    response_id    = one(aws_cloudfront_response_headers_policy.posthog[*].id)
    routes         = jsondecode(file("${path.module}/routes.json"))
  }
}
