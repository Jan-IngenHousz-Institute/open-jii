variable "environment" {
  description = "Environment name, such as dev or prod"
  type        = string
}

variable "databricks_account_id" {
  description = "Databricks account ID, the external ID the cross-account role requires"
  type        = string
}

variable "kinesis_role_name" {
  description = "Name of the IAM role the Kinesis credential uses, or null for none"
  type        = string
  default     = null
}

variable "kinesis_role_arn" {
  description = "ARN of the IAM role the Kinesis credential uses, or null for none"
  type        = string
  default     = null
}
