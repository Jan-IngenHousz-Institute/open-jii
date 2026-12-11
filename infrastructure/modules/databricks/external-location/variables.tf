variable "external_location_name" {
  description = "Name of the external location"
  type        = string
}

variable "bucket_name" {
  description = "Name of the S3 bucket for the external location"
  type        = string
}

variable "external_location_path" {
  description = "Path within the S3 bucket for the external location"
  type        = string
  default     = "external"
}

variable "storage_credential_name" {
  description = "Name of the storage credential to use for this external location"
  type        = string
}

variable "environment" {
  description = "Environment name (dev/prod)"
  type        = string
}

variable "comment" {
  description = "Comment for the external location"
  type        = string
  default     = ""
}

variable "isolation_mode" {
  description = "Isolation mode for the external location (ISOLATION_MODE_ISOLATED or ISOLATION_MODE_OPEN)"
  type        = string
  default     = "ISOLATION_MODE_ISOLATED"
}

variable "enable_file_events" {
  description = "When true, Databricks creates an SNS topic and an SQS queue in this account and tells readers of new files through them, so Auto Loader stops listing the folder. The storage credential needs the file events permissions on the bucket."
  type        = bool
  default     = false
}

variable "read_only" {
  description = "When true, Databricks validates the credential with a read-only probe (GetObject/ListBucket) instead of write+delete. Use for external locations that are never written to by Databricks."
  type        = bool
  default     = false
}

variable "grants" {
  description = "Map of grants to create on the external location. Each grant should specify a principal (application ID) and a list of privileges."
  type = map(object({
    principal  = string
    privileges = list(string)
  }))
  default = {}
}