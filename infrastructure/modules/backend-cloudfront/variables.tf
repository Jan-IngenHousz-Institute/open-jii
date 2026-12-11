variable "service_name" {
  description = "Name of the service for tagging and naming resources"
  type        = string
  default     = "backend-api"
}

variable "environment" {
  description = "Deployment environment (e.g. 'dev', 'prod')"
  type        = string
}

variable "alb_domain_name" {
  description = "Domain name of the ALB that CloudFront will use as an origin"
  type        = string
}

variable "vpc_origin_id" {
  description = "CloudFront VPC origin of an internal ALB. When set, CloudFront reaches the ALB through it and sends no custom header."
  type        = string
  default     = null
}

variable "custom_header_name" {
  description = "Name of the custom header used to restrict an internet-facing ALB to CloudFront"
  type        = string
  default     = "X-Origin-Verify"
}

variable "custom_header_value" {
  description = "Value of the custom header used to restrict an internet-facing ALB to CloudFront (generated with OpenSSL). Unused with vpc_origin_id."
  type        = string
  sensitive   = true
  default     = null
}

variable "price_class" {
  description = "CloudFront price class (PriceClass_All, PriceClass_200, PriceClass_100)"
  type        = string
  default     = "PriceClass_100"
}

variable "default_ttl" {
  description = "Default TTL for cached objects (in seconds)"
  type        = number
  default     = 0 # Default to no caching for APIs
}

variable "max_ttl" {
  description = "Maximum TTL for cached objects (in seconds)"
  type        = number
  default     = 0 # Default to no caching for APIs
}

variable "enable_mcp" {
  description = "Enable the separate non-caching CloudFront behavior for /mcp."
  type        = bool
  default     = false
}

variable "forwarded_headers" {
  description = "List of headers to forward to the origin from the default cache behavior"
  type        = list(string)
  default = [
    # The origin compresses its own responses, so it has to see what the viewer accepts.
    "Accept-Encoding",
    "Authorization",
    "Host",
    "Origin",
    "Referer",
    "User-Agent",
    "Content-Type",
    "x-api-key-id",
    "x-databricks-signature",
    "x-databricks-timestamp",
  ]
}

variable "custom_domain" {
  description = "Custom domain name for the CloudFront distribution (e.g. api.example.com)"
  type        = string
  default     = ""
}

variable "blocked_countries" {
  description = "List of countries to block (ISO 3166-1 alpha-2 codes)"
  type        = list(string)
  default     = []
}

variable "certificate_arn" {
  description = "ARN of the ACM certificate for the custom domain"
  type        = string
  default     = ""
}

variable "waf_acl_id" {
  description = "ARN of the WAFv2 ACL to associate with the CloudFront distribution"
  type        = string
  default     = ""
}

variable "enable_logging" {
  description = "Enable CloudFront access logging"
  type        = bool
  default     = true
}

variable "log_bucket" {
  description = "S3 bucket name for CloudFront access logs"
  type        = string
  default     = ""
}

variable "tags" {
  description = "Additional tags to apply to all resources"
  type        = map(string)
  default     = {}
}
