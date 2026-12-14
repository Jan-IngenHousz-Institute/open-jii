mock_provider "aws" {}
variables {
  project_name = "open-jii"
  deployment   = "dev"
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
    condition     = !output.analytics_edge.recording_gate && output.analytics_edge.response_id == null && length(aws_cloudfront_response_headers_policy.posthog) == 0 && sha256(aws_cloudfront_function.posthog_rewrite.code) == "1150401312dbdc7126f106f007d5fe90be559aef8fe4b27664f6d85d89d2eda4"
    error_message = "Keep the original byte-for-byte prefix rewrite and no response policy before rollout."
  }
}

run "prod_gate" {
  command = plan
  variables {
    deployment     = "prod"
    environment    = "prod"
    recording_gate = true
  }
  assert {
    condition     = output.analytics_edge.recording_gate && aws_cloudfront_function.posthog_rewrite.code == templatefile("viewer.js.tftpl", { gate = true, cookie = jsonencode(jsondecode(file("consent.json")).prod) })
    error_message = "Use the production cookie in the enabled function."
  }
  assert {
    condition     = one(one(aws_cloudfront_response_headers_policy.posthog[0].remove_headers_config).items).header == "Set-Cookie"
    error_message = "Discard upstream cookies on every response."
  }
}

run "dr_off" {
  command = plan
  variables {
    deployment  = "dr"
    environment = "prod"
  }
  assert {
    condition     = output.analytics_edge.response_id == null && sha256(aws_cloudfront_function.posthog_rewrite.code) == "1150401312dbdc7126f106f007d5fe90be559aef8fe4b27664f6d85d89d2eda4"
    error_message = "DR must preserve the existing rewrite before the joint rollout."
  }
}
run "dr_on" {
  command = plan
  variables {
    deployment     = "dr"
    environment    = "prod"
    recording_gate = true
  }
  assert {
    condition     = one(one(aws_cloudfront_response_headers_policy.posthog[0].remove_headers_config).items).header == "Set-Cookie" && aws_cloudfront_response_headers_policy.posthog[0].name == "open-jii-dr-posthog-response" && aws_cloudfront_function.posthog_rewrite.code == templatefile("viewer.js.tftpl", { gate = true, cookie = jsonencode(jsondecode(file("consent.json")).prod) })
    error_message = "DR must apply the primary cookie and strip response cookies with its own policy."
  }
}
