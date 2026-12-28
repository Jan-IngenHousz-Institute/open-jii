variable "aws_region" {
  description = "AWS DR region (eu-west-1)"
  type        = string
  default     = "eu-west-1"
}

variable "environment" {
  description = "Environment name used for resource naming"
  type        = string
  default     = "dr"
}

variable "primary_environment" {
  description = "The environment DR stands in for, whose secrets it reads through their replicas: prod, or dev for a drill against dev"
  type        = string
  default     = "prod"

  validation {
    condition     = contains(["dev", "prod"], var.primary_environment)
    error_message = "primary_environment must be dev or prod."
  }
}

variable "aurora_snapshot_identifier" {
  description = "RDS snapshot ARN (arn:aws:rds:eu-west-1:...) to restore Aurora from. When null (default), the DR env automatically discovers the most recent snapshot copied to the DR region by AWS Backup. Override only when you need to restore from a specific point in time."
  type        = string
  default     = null
}

variable "existing_route53_zone_id" {
  description = "Route53 hosted zone ID that already owns var.domain_name. For a prod failover this is the prod zone (openjii.org). For a dev drill this is the dev zone (dev.openjii.org). DR reuses this zone instead of creating a new one — supply via tfvars, never hardcode."
  type        = string
}

variable "enable_ses_cutover" {
  description = "Set to true only during an actual failover (not drills). When true, creates an SES identity for mail-dr.<domain> in eu-west-1, with an SMTP user and its own DNS records, and the backend sends from it. When false (default), the backend sends from the primary's mail.<domain>. Neither touches the primary's records. Either way the backend's SMTP address is set with `pnpm secrets:ses-smtp dr`, as docs/runbooks/procedures/dr-failover.md describes."
  type        = bool
  default     = false
}

variable "enable_dns_cutover" {
  description = "Set to true ONLY when performing the actual DR failover. When true, DR's distributions take the public domain names and the DNS records point at them. Move the names off the primary's distributions first, as docs/runbooks/procedures/dr-failover.md describes, or CloudFront refuses the apply. Default false lets you deploy and validate the entire stack without touching live traffic."
  type        = bool
  default     = false
}

variable "databricks_account_id" {
  description = "Databricks Account ID"
  type        = string
  sensitive   = true
}

variable "databricks_host" {
  description = "Databricks workspace URL (same prod workspace — global service)"
  type        = string
  sensitive   = true
}

variable "databricks_catalog_name" {
  description = "Databricks Unity Catalog name created in prod. Passed directly because the Databricks workspace is not re-provisioned in DR."
  type        = string
  default     = "open_jii_prod"
}

variable "databricks_service_principal_client_id" {
  description = "Client ID of the node service principal from the prod Databricks workspace."
  type        = string
  sensitive   = true
}

variable "databricks_data_upload_job_id" {
  description = "Databricks Data Upload Job ID (from prod workspace). Used by the backend to trigger user-initiated data uploads (CSV, ambyte, …)."
  type        = string
  sensitive   = true
}

variable "databricks_data_export_job_id" {
  description = "Databricks Data Export Job ID (from prod workspace)."
  type        = string
  sensitive   = true
}

variable "kinesis_credential_id" {
  description = "Databricks storage credential ID for Kinesis (same value as prod)"
  type        = string
}

# ── Shared with prod ─────────────────────────────────────────────────────────

variable "slack_webhook_url" {
  description = "Slack webhook URL for notifications"
  type        = string
  sensitive   = true
}

variable "slack_channel" {
  description = "Slack channel for monitoring notifications"
  type        = string
  default     = "#jii-monitoring"
}

variable "domain_name" {
  description = "Apex domain for this DR target (e.g. openjii.org for a prod failover, dev.openjii.org for a dev drill). Must match the Route53 zone supplied via existing_route53_zone_id and the ACM certs that already exist in us-east-1. No default — always supply explicitly via tfvars."
  type        = string
}

variable "backend_container_port" {
  description = "Backend container port"
  type        = number
  default     = 3020
}

variable "backend_status_update_webhook_path" {
  description = "Path for status update webhooks on the backend service"
  type        = string
  default     = "/api/v1/experiments/:id/provisioning-status"
}

variable "backend_databricks_warehouse_id" {
  description = "Databricks warehouse ID for backend service"
  type        = string
  sensitive   = true
}

variable "api_cloudfront_header_value" {
  description = "Custom header value for CloudFront-ALB authentication"
  type        = string
  sensitive   = true
}

# Mailchimp configuration variables
variable "posthog_key" {
  description = "PostHog project API key"
  type        = string
  sensitive   = true
}

variable "posthog_host" {
  description = "PostHog instance host URL"
  type        = string
  default     = "https://eu.i.posthog.com"
}
