mock_provider "aws" {}

run "mcp_behavior_forwards_protocol_headers_without_caching" {
  command = plan

  variables {
    environment         = "test"
    alb_domain_name     = "api.example.com"
    custom_header_value = "test-value"
    enable_mcp          = true
  }

  assert {
    condition = length([
      for behavior in aws_cloudfront_distribution.api_distribution.ordered_cache_behavior : behavior
      if behavior.path_pattern == "/mcp" &&
      behavior.min_ttl == 0 &&
      behavior.default_ttl == 0 &&
      behavior.max_ttl == 0 &&
      contains(behavior.allowed_methods, "POST") &&
      length(setsubtract(
        ["Authorization", "MCP-Protocol-Version", "Mcp-Method", "Mcp-Name"],
        one(behavior.forwarded_values).headers
      )) == 0
    ]) == 1
    error_message = "The exact MCP route must forward the protocol headers and disable caching."
  }
}
