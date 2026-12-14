mock_provider "aws" {}
variables {
  project_name = "open-jii"
  environment  = "dev"
}

run "upstream_boundary" {
  command = plan
  assert {
    condition     = aws_cloudfront_function.posthog_rewrite.name == "open-jii-posthog-rewrite" && aws_cloudfront_origin_request_policy.posthog_passthrough.name == "open-jii-posthog-passthrough"
    error_message = "Keep the deployed function and request policy names."
  }
  assert {
    condition = (one(aws_cloudfront_origin_request_policy.posthog_passthrough.cookies_config).cookie_behavior == "none" &&
      one(aws_cloudfront_origin_request_policy.posthog_passthrough.query_strings_config).query_string_behavior == "all" &&
      one(aws_cloudfront_origin_request_policy.posthog_passthrough.headers_config).header_behavior == "whitelist" &&
    toset(one(one(aws_cloudfront_origin_request_policy.posthog_passthrough.headers_config).headers).items) == toset(["content-type", "origin"]))
    error_message = "Forward flags queries and only content-type and origin. Never forward cookies, authorization or referer."
  }
  assert {
    condition     = one(one(aws_cloudfront_response_headers_policy.posthog.remove_headers_config).items).header == "Set-Cookie"
    error_message = "Discard upstream cookies on every response."
  }
  assert {
    condition     = !output.analytics_edge.recording_gate && aws_cloudfront_function.posthog_rewrite.code == templatefile("viewer.js.tftpl", { gate = "false", cookie = jsonencode(jsondecode(file("consent.json")).dev) })
    error_message = "Roll out the shared consent cookie before enforcing recording consent."
  }
}

run "prod_gate" {
  command = plan
  variables {
    environment    = "prod"
    recording_gate = true
  }
  assert {
    condition     = output.analytics_edge.recording_gate && aws_cloudfront_function.posthog_rewrite.code == templatefile("viewer.js.tftpl", { gate = "true", cookie = jsonencode(jsondecode(file("consent.json")).prod) })
    error_message = "Use the production cookie in the enabled function."
  }
}
