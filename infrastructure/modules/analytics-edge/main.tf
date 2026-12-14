variable "project_name" { type = string }
variable "environment" {
  type = string
  validation {
    condition     = contains(["dev", "prod"], var.environment)
    error_message = "Choose the environment whose browser consent is required."
  }
}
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
  comment = "Check recording consent and strip /ingest for PostHog"
  publish = true
  code = templatefile("${path.module}/viewer.js.tftpl", {
    cookie = jsonencode(local.cookies[var.environment])
    gate   = jsonencode(var.recording_gate)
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
  name = "${var.project_name}-posthog-response"
  remove_headers_config {
    items { header = "Set-Cookie" }
  }
}

output "config" {
  value = {
    recording_gate = var.recording_gate
    viewer_arn     = aws_cloudfront_function.posthog_rewrite.arn
    request_id     = aws_cloudfront_origin_request_policy.posthog_passthrough.id
    response_id    = aws_cloudfront_response_headers_policy.posthog.id
    routes = [
      {
        pattern  = "/ingest/static/*"
        id       = "PostHogAssets"
        host     = "eu-assets.i.posthog.com"
        methods  = ["GET", "HEAD"]
        cache    = "658327ea-f89d-4fab-a63d-7e88639e58f6"
        compress = true
      },
      {
        pattern  = "/ingest/*"
        id       = "PostHogIngest"
        host     = "eu.i.posthog.com"
        methods  = ["DELETE", "GET", "HEAD", "OPTIONS", "PATCH", "POST", "PUT"]
        cache    = "4135ea2d-6df8-44a3-9df3-4b5a84be39ad"
        compress = false
      }
    ]
  }
}
