variable "stream_name" {
  description = "Name of the Kinesis Data Stream"
  type        = string
}

variable "shard_count" {
  description = "Number of shards for the stream"
  type        = number
  default     = 1
}

variable "retention_period_hours" {
  description = "Data retention period in hours"
  type        = number
  default     = 24
}

variable "role_name" {
  description = "Name of the IAM role for Unity Catalog Kinesis access"
  type        = string
  default     = "unity-catalog-kinesis-role"
}

variable "policy_name" {
  description = "Name of the IAM policy for Kinesis access"
  type        = string
  default     = "unity-catalog-kinesis-policy"
}

variable "databricks_unity_catalog_role_arn" {
  description = "ARN of the Databricks Unity Catalog role"
  type        = string
  default     = "arn:aws:iam::414351767826:role/unity-catalog-prod-UCMasterRole-14S5ZJVKOTYTL"
}

variable "workspace_kinesis_credential_id" {
  description = "The ID of the Kinesis credential coming from the databricks workspace module"
  type        = string
}

variable "self_trust_by_condition" {
  description = "Let the role assume itself through a condition on the account instead of by name. A role created in one apply needs it, because IAM refuses a trust policy that names a role before it exists."
  type        = bool
  default     = false
}
