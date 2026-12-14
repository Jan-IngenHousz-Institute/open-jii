mock_provider "aws" {
  mock_resource "aws_cloudfront_function" {
    defaults = { arn = "arn:aws:cloudfront::123456789012:function/analytics" }
  }
}

override_resource {
  target = aws_cloudfront_function.forward_host_header
  values = { arn = "arn:aws:cloudfront::123456789012:function/web" }
}

mock_provider "aws" {
  alias = "us_east_1"
  mock_resource "aws_lambda_function" {
    defaults = { qualified_arn = "arn:aws:lambda:us-east-1:123456789012:function:hash:1" }
  }
  mock_resource "aws_iam_role" {
    defaults = { arn = "arn:aws:iam::123456789012:role/mock" }
  }
}
mock_provider "archive" {}

variables {
  project_name               = "open-jii"
  analytics_environment      = "prod"
  deployment                 = "prod"
  assets_bucket_name         = "assets"
  assets_bucket_domain_name  = "assets.invalid"
  server_function_url_domain = "server.invalid"
  image_function_url_domain  = "image.invalid"
}

run "web_ingest" {
  command = plan
  variables { analytics_recording_gate = true }
  assert {
    condition = { for origin in aws_cloudfront_distribution.distribution.origin :
      origin.origin_id => origin.domain_name if startswith(origin.origin_id, "PostHog")
    } == { PostHogAssets = "eu-assets.i.posthog.com", PostHogIngest = "eu.i.posthog.com" }
    error_message = "Use the fixed EU PostHog endpoints."
  }
  assert {
    condition = output.analytics_edge.recording_gate && [for b in aws_cloudfront_distribution.distribution.ordered_cache_behavior :
      b.path_pattern if startswith(b.path_pattern, "/ingest/")] == ["/ingest/static/*", "/ingest/*"] && alltrue([
        for b in aws_cloudfront_distribution.distribution.ordered_cache_behavior :
        b.target_origin_id == (b.path_pattern == "/ingest/*" ? "PostHogIngest" : "PostHogAssets") &&
        b.cache_policy_id == (b.path_pattern == "/ingest/*" ? "4135ea2d-6df8-44a3-9df3-4b5a84be39ad" : "658327ea-f89d-4fab-a63d-7e88639e58f6") &&
        b.origin_request_policy_id == (b.path_pattern == "/ingest/*" ? output.analytics_edge.request_id : null) &&
        output.analytics_edge.response_id != null &&
        b.response_headers_policy_id == output.analytics_edge.response_id &&
        one(b.function_association).event_type == "viewer-request" &&
        one(b.function_association).function_arn == output.analytics_edge.viewer_arn
        if startswith(b.path_pattern, "/ingest/")
    ])
    error_message = "Both web routes require the shared viewer and both policies."
  }
}

run "before_rollout" {
  command = plan
  variables { analytics_recording_gate = false }
  assert {
    condition = [for b in aws_cloudfront_distribution.distribution.ordered_cache_behavior : b.path_pattern if startswith(b.path_pattern, "/ingest/")] == ["/ingest/static/*", "/ingest/*"] && alltrue([
      for b in aws_cloudfront_distribution.distribution.ordered_cache_behavior :
      b.cache_policy_id == (b.path_pattern == "/ingest/*" ? "4135ea2d-6df8-44a3-9df3-4b5a84be39ad" : "658327ea-f89d-4fab-a63d-7e88639e58f6") &&
      b.origin_request_policy_id == (b.path_pattern == "/ingest/*" ? output.analytics_edge.request_id : null) &&
      b.response_headers_policy_id == null && one(b.function_association).function_arn == output.analytics_edge.viewer_arn
      if startswith(b.path_pattern, "/ingest/")
    ])
    error_message = "Retain the original web ingest settings until both environments have the new client."
  }
}

run "dr_before_rollout" {
  command = plan
  variables {
    deployment               = "dr"
    analytics_recording_gate = false
  }
  assert {
    condition = !output.analytics_edge.recording_gate && alltrue([
      for b in aws_cloudfront_distribution.distribution.ordered_cache_behavior :
      b.response_headers_policy_id == null && one(b.function_association).function_arn == output.analytics_edge.viewer_arn
      if startswith(b.path_pattern, "/ingest/")
    ])
    error_message = "DR must preserve both routes before rollout."
  }
}

run "dr_after_rollout" {
  command = plan
  variables {
    deployment               = "dr"
    analytics_recording_gate = true
  }
  assert {
    condition = output.analytics_edge.recording_gate && output.analytics_edge.response_id != null && length([
      for b in aws_cloudfront_distribution.distribution.ordered_cache_behavior : b
      if startswith(b.path_pattern, "/ingest/") && b.response_headers_policy_id == output.analytics_edge.response_id && one(b.function_association).function_arn == output.analytics_edge.viewer_arn
    ]) == 2
    error_message = "DR needs the same recording and response checks as production."
  }
}
