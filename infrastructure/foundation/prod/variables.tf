variable "aws_region" {
  description = "The AWS region for resources"
  type        = string
  default     = "eu-central-1"
}

variable "environment" {
  description = "The environment name"
  type        = string
  default     = "prod"
}

variable "dr_region" {
  description = "The AWS region the s3 module's DR provider points at"
  type        = string
  default     = "eu-west-1"
}

variable "databricks_account_id" {
  description = "Databricks account ID"
  type        = string
  sensitive   = true
}

# Ephemeral, so the plan does not save it: the plan and the apply sign in as different service
# principals, and a saved value would have to match at the apply.
variable "databricks_client_id" {
  description = "The service principal's client ID for Databricks authentication; unused under databricks-cli"
  type        = string
  sensitive   = true
  ephemeral   = true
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
