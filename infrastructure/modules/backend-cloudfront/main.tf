# Backend API CloudFront Distribution
# Secures ALB by placing CloudFront in front, restricting direct access

resource "aws_cloudfront_distribution" "api_distribution" {
  enabled             = true
  is_ipv6_enabled     = true
  comment             = "API Distribution for ${var.service_name}-${var.environment}"
  default_root_object = ""
  price_class         = var.price_class
  http_version        = "http2and3" # Enable HTTP/2 and HTTP/3 for better performance

  # ALB Origin. An internal ALB is reached through its VPC origin, which carries the protocol
  # settings itself; an internet-facing one only forwards requests that carry the custom header.
  origin {
    domain_name = var.alb_domain_name
    origin_id   = "alb-${var.service_name}-${var.environment}"

    dynamic "vpc_origin_config" {
      for_each = var.vpc_origin_id != null ? [1] : []
      content {
        vpc_origin_id            = var.vpc_origin_id
        origin_read_timeout      = 60
        origin_keepalive_timeout = 5
      }
    }

    dynamic "custom_origin_config" {
      for_each = var.vpc_origin_id == null ? [1] : []
      content {
        http_port                = 80
        https_port               = 443
        origin_protocol_policy   = "https-only"
        origin_ssl_protocols     = ["TLSv1.2"]
        origin_read_timeout      = 60
        origin_keepalive_timeout = 5
      }
    }

    dynamic "custom_header" {
      for_each = var.vpc_origin_id == null ? [1] : []
      content {
        name  = var.custom_header_name
        value = var.custom_header_value
      }
    }
  }

  # Default cache behavior
  default_cache_behavior {
    allowed_methods        = ["DELETE", "GET", "HEAD", "OPTIONS", "PATCH", "POST", "PUT"]
    cached_methods         = ["GET", "HEAD", "OPTIONS"]
    target_origin_id       = "alb-${var.service_name}-${var.environment}" # Corrected to match origin_id
    viewer_protocol_policy = "redirect-to-https"                          # Force HTTPS for all clients

    # Cache settings - minimal for API
    min_ttl     = 0
    default_ttl = var.default_ttl # Short caching for APIs, can be 0
    max_ttl     = var.max_ttl     # Maximum cache duration, can be low for APIs

    # Forward the selected headers and all cookies and query strings.
    forwarded_values {
      query_string = true
      headers      = var.forwarded_headers

      cookies {
        forward = "all" # Forward all cookies to origin
      }
    }
  }

  # CloudFront keeps these origin errors for 10 seconds by default, even with the TTLs above at 0,
  # and the cache key holds no API key, so one caller's error would answer another caller's request.
  dynamic "custom_error_response" {
    for_each = toset([404, 414, 500, 501, 502, 503, 504])
    content {
      error_code            = custom_error_response.value
      error_caching_min_ttl = 0
    }
  }

  dynamic "ordered_cache_behavior" {
    for_each = var.enable_mcp ? [1] : []
    content {
      path_pattern           = "/mcp"
      allowed_methods        = ["DELETE", "GET", "HEAD", "OPTIONS", "PATCH", "POST", "PUT"]
      cached_methods         = ["GET", "HEAD"]
      target_origin_id       = "alb-${var.service_name}-${var.environment}"
      viewer_protocol_policy = "redirect-to-https"
      compress               = false
      min_ttl                = 0
      default_ttl            = 0
      max_ttl                = 0

      forwarded_values {
        query_string = true
        headers = [
          "Accept",
          "Accept-Encoding",
          "Authorization",
          "Content-Type",
          "Host",
          "MCP-Protocol-Version",
          "Mcp-Method",
          "Mcp-Name",
          "Origin",
          "User-Agent",
        ]

        cookies {
          forward = "all"
        }
      }
    }
  }

  # Custom domain configuration
  aliases = var.custom_domain != "" ? [var.custom_domain] : []

  # Geographic restriction (optional)
  restrictions {
    geo_restriction {
      restriction_type = length(var.blocked_countries) > 0 ? "blacklist" : "none"
      locations        = var.blocked_countries
    }
  }

  # SSL/TLS certificate configuration
  viewer_certificate {
    acm_certificate_arn            = var.certificate_arn != "" ? var.certificate_arn : null
    ssl_support_method             = var.certificate_arn != "" ? "sni-only" : null
    minimum_protocol_version       = "TLSv1.2_2021" # Latest TLS version for enhanced security
    cloudfront_default_certificate = var.certificate_arn == "" ? true : false
  }

  # Web Application Firewall integration
  web_acl_id = var.waf_acl_id

  # Access logging to S3
  dynamic "logging_config" {
    for_each = var.enable_logging && var.log_bucket != "" ? [1] : []
    content {
      include_cookies = false
      bucket          = "${var.log_bucket}.s3.amazonaws.com"
      prefix          = "cloudfront-logs/${var.service_name}-${var.environment}"
    }
  }

  tags = merge(
    {
      Name        = "${var.service_name}-cloudfront-${var.environment}"
      Environment = var.environment
      Service     = var.service_name
      ManagedBy   = "Terraform"
    },
    var.tags
  )
}
