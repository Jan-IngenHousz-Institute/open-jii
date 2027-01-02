# Route53 module outputs

output "route53_zone_id" {
  description = "Route53 zone ID"
  value       = local.zone_id
}

output "domain_name" {
  description = "Domain name"
  value       = var.domain_name
}

output "regional_services_certificate_arn" {
  description = "ARN of the ACM certificate for regional services (e.g., ALB)"
  value       = aws_acm_certificate.regional_services_cert.arn
}

output "name_servers" {
  description = "Name servers for the Route53 zone (empty list when reusing an existing zone)"
  value       = try(aws_route53_zone.main[0].name_servers, [])
}

output "environment_domain" {
  description = "Environment domain name"
  value       = local.base_domain
}

output "api_domain" {
  description = "API domain name for environment"
  value       = "api.${local.base_domain}"
}

output "docs_domain" {
  description = "Docs domain name for environment"
  value       = "docs.${local.base_domain}"
}

output "status_domain" {
  description = "Public status page domain name for environment"
  value       = "status.${local.base_domain}"
}

output "cloudfront_domains" {
  description = "A map of CloudFront domain logical names to their domain names."
  value       = var.cloudfront_domain_configs
}

output "cloudfront_certificate_arns" {
  description = "A map of CloudFront domain logical names to their ACM certificate ARNs in us-east-1."
  value = var.existing_cloudfront_certificate_arns != null ? var.existing_cloudfront_certificate_arns : {
    for key, validation in aws_acm_certificate_validation.cloudfront_certs_validation : key => validation.certificate_arn
  }
}

output "health_check_id" {
  description = "Route53 health check ID for active site-up monitoring (empty string when enable_health_check=false)"
  value       = try(aws_route53_health_check.site_up[0].id, "")
}
