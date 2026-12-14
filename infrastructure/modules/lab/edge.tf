resource "aws_acm_certificate" "regional" {
  domain_name       = local.host
  validation_method = "DNS"
  lifecycle { create_before_destroy = true }
}

resource "aws_acm_certificate" "edge" {
  provider          = aws.edge
  domain_name       = local.host
  validation_method = "DNS"
  lifecycle { create_before_destroy = true }
}

# ACM reuses the validation token across regions in a single account.
resource "aws_route53_record" "validation" {
  zone_id = var.platform.zone_id
  name    = one(aws_acm_certificate.regional.domain_validation_options).resource_record_name
  type    = "CNAME"
  records = [one(aws_acm_certificate.regional.domain_validation_options).resource_record_value]
  ttl     = 300
}

resource "aws_acm_certificate_validation" "regional" {
  certificate_arn         = aws_acm_certificate.regional.arn
  validation_record_fqdns = [aws_route53_record.validation.fqdn]
}

resource "aws_acm_certificate_validation" "edge" {
  provider                = aws.edge
  certificate_arn         = aws_acm_certificate.edge.arn
  validation_record_fqdns = [aws_route53_record.validation.fqdn]
}

module "alb" {
  source             = "../alb"
  service_name       = "lab"
  environment        = var.environment
  internal           = true
  idle_timeout       = 90
  enable_access_logs = false
  vpc_id             = var.platform.vpc_id
  subnet_ids         = var.platform.subnets
  security_groups    = [var.platform.alb_sg]
  container_port     = 3000
  certificate_arn    = aws_acm_certificate_validation.regional.certificate_arn
  health_check_path  = "/api/live"
  tags               = local.tags
}

resource "aws_cloudfront_function" "canonical" {
  name    = "${local.name}-canonical"
  runtime = "cloudfront-js-2.0"
  publish = true
  code = templatefile("${path.module}/canonical.js.tftpl", {
    allow_search_indexing = local.indexing
    canonical_host        = jsonencode(local.host)
    dev                   = !local.prod
  })
}

resource "aws_route53_record" "lab" {
  for_each = local.active ? toset(["A", "AAAA"]) : toset([])
  zone_id  = var.platform.zone_id
  name     = local.host
  type     = each.key
  alias {
    name                   = aws_cloudfront_distribution.app.domain_name
    zone_id                = aws_cloudfront_distribution.app.hosted_zone_id
    evaluate_target_health = false
  }
}

resource "aws_cloudwatch_metric_alarm" "unhealthy" {
  alarm_name          = "${local.name}-unhealthy"
  namespace           = "AWS/ApplicationELB"
  metric_name         = "UnHealthyHostCount"
  statistic           = "Maximum"
  period              = 60
  evaluation_periods  = 3
  comparison_operator = "GreaterThanThreshold"
  threshold           = 0
  treat_missing_data  = "notBreaching"
  dimensions = {
    LoadBalancer = split("loadbalancer/", module.alb.alb_arn)[1]
    TargetGroup  = split(":", module.alb.target_group_arn)[5]
  }
}
