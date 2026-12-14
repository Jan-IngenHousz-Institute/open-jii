data "aws_cloudfront_cache_policy" "disabled" {
  name = "Managed-CachingDisabled"
}
data "aws_cloudfront_origin_request_policy" "viewer" {
  name = "Managed-AllViewerAndCloudFrontHeaders-2022-06"
}
# CloudFront caches only what the origin marks cacheable. The origin
# sends "public, max-age=31536000, immutable" for successful fingerprinted build
# files and "no-store" for everything else, including missing build files and
# any response that sets a cookie (server/response-headers.ts). A zero minimum
# and default TTL makes no-store and a missing Cache-Control uncacheable; a
# managed policy with a minimum TTL above zero would cache them anyway.
resource "aws_cloudfront_cache_policy" "build_files" {
  name        = "${local.name}-build-files"
  comment     = "Fingerprinted build files; honours origin Cache-Control only"
  min_ttl     = 0
  default_ttl = 0
  max_ttl     = 31536000
  parameters_in_cache_key_and_forwarded_to_origin {
    enable_accept_encoding_brotli = true
    enable_accept_encoding_gzip   = true
    cookies_config { cookie_behavior = "none" }
    headers_config { header_behavior = "none" }
    query_strings_config { query_string_behavior = "none" }
  }
}
resource "aws_cloudfront_distribution" "app" {
  web_acl_id          = aws_wafv2_web_acl.app.arn
  enabled             = true
  is_ipv6_enabled     = true
  comment             = local.name
  price_class         = "PriceClass_100"
  http_version        = "http2and3"
  wait_for_deployment = true
  aliases             = local.active ? [local.host] : []
  origin {
    domain_name = module.alb.alb_dns_name
    origin_id   = local.name
    vpc_origin_config {
      vpc_origin_id       = module.alb.vpc_origin_id
      origin_read_timeout = 90
    }
  }
  dynamic "origin" {
    for_each = var.analytics_edge.routes
    content {
      origin_id   = origin.value.id
      domain_name = origin.value.host

      custom_origin_config {
        http_port              = 80
        https_port             = 443
        origin_protocol_policy = "https-only"
        origin_ssl_protocols   = ["TLSv1.2"]
      }
    }
  }

  default_cache_behavior {
    target_origin_id         = local.name
    viewer_protocol_policy   = "redirect-to-https"
    allowed_methods          = ["DELETE", "GET", "HEAD", "OPTIONS", "PATCH", "POST", "PUT"]
    cached_methods           = ["GET", "HEAD"]
    cache_policy_id          = data.aws_cloudfront_cache_policy.disabled.id
    origin_request_policy_id = data.aws_cloudfront_origin_request_policy.viewer.id
    compress                 = true
    function_association {
      event_type   = "viewer-request"
      function_arn = aws_cloudfront_function.canonical.arn
    }
  }
  dynamic "ordered_cache_behavior" {
    for_each = var.analytics_edge.routes
    iterator = route
    content {
      path_pattern               = route.value.pattern
      target_origin_id           = route.value.id
      viewer_protocol_policy     = "redirect-to-https"
      allowed_methods            = route.value.methods
      cached_methods             = ["GET", "HEAD"]
      compress                   = route.value.compress
      cache_policy_id            = route.value.cache
      origin_request_policy_id   = route.value.id == "PostHogIngest" ? var.analytics_edge.request_id : null
      response_headers_policy_id = var.analytics_edge.response_id

      function_association {
        event_type   = "viewer-request"
        function_arn = var.analytics_edge.viewer_arn
      }
    }
  }

  # Only app build files may be served from the Lab cache. Origin and
  # viewer request handling match the default behavior.
  ordered_cache_behavior {
    path_pattern             = "/_build/*"
    target_origin_id         = local.name
    viewer_protocol_policy   = "redirect-to-https"
    allowed_methods          = ["GET", "HEAD"]
    cached_methods           = ["GET", "HEAD"]
    cache_policy_id          = aws_cloudfront_cache_policy.build_files.id
    origin_request_policy_id = data.aws_cloudfront_origin_request_policy.viewer.id
    compress                 = true
    function_association {
      event_type   = "viewer-request"
      function_arn = aws_cloudfront_function.canonical.arn
    }
  }
  # Auth failures and transient origin errors must not be shared between viewers.
  dynamic "custom_error_response" {
    for_each = toset([400, 403, 404, 405, 414, 416, 500, 501, 502, 503, 504])
    content {
      error_code            = custom_error_response.value
      error_caching_min_ttl = 0
    }
  }
  restrictions {
    geo_restriction { restriction_type = "none" }
  }
  viewer_certificate {
    acm_certificate_arn      = aws_acm_certificate_validation.edge.certificate_arn
    ssl_support_method       = "sni-only"
    minimum_protocol_version = "TLSv1.2_2021"
  }
  lifecycle { prevent_destroy = true }
}
