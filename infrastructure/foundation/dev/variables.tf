variable "aws_region" {
  description = "The AWS region for resources"
  type        = string
  default     = "eu-central-1"
}

variable "environment" {
  description = "The environment name"
  type        = string
  default     = "dev"
}

variable "databricks_account_id" {
  description = "Databricks account ID"
  type        = string
  sensitive   = true
}

variable "databricks_client_id" {
  description = "The service principal's client ID for Databricks authentication; unused under databricks-cli"
  type        = string
  sensitive   = true
  default     = null
}

variable "databricks_auth_type" {
  description = "How the Databricks provider authenticates: github-oidc from a GitHub Actions job, or databricks-cli with your own `databricks auth login` for a local plan"
  type        = string
  default     = "github-oidc"

  validation {
    condition     = contains(["github-oidc", "databricks-cli"], var.databricks_auth_type)
    error_message = "databricks_auth_type must be github-oidc or databricks-cli."
  }
}
