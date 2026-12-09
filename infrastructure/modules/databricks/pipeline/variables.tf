variable "name" {
  description = "Name of the pipeline"
  type        = string
}

variable "schema_name" {
  description = "Schema name for the pipeline output"
  type        = string
}

variable "description" {
  description = "Description of the pipeline purpose"
  type        = string
  default     = "Data pipeline managed by Terraform"
}

variable "notebook_paths" {
  description = "List of notebook paths to include in the pipeline"
  type        = list(string)
}

variable "configuration" {
  description = "Pipeline configuration parameters"
  type        = map(string)
  default     = {}
}

# AUTO CDC needs PRO and expectations need ADVANCED, so a pipeline that uses either fails on a
# lower edition. Declared rather than inherited from a provider default.
variable "edition" {
  description = "Pipeline product edition: CORE, PRO or ADVANCED"
  type        = string
  default     = "ADVANCED"

  validation {
    condition     = contains(["CORE", "PRO", "ADVANCED"], var.edition)
    error_message = "edition must be one of CORE, PRO or ADVANCED."
  }
}

variable "development_mode" {
  description = "Whether to run the pipeline in development mode"
  type        = bool
  default     = true
}

variable "continuous_mode" {
  description = "Whether the pipeline should run continuously (streaming) or on a trigger"
  type        = bool
  default     = false
}

variable "node_type_id" {
  description = "The node type ID to use for the pipeline cluster"
  type        = string
  default     = null
}

variable "driver_node_type_id" {
  description = "The node type ID for the driver. Defaults to the worker node type."
  type        = string
  default     = null
}

variable "spark_conf" {
  description = "Spark configuration for the pipeline cluster"
  type        = map(string)
  default     = {}
}

variable "spark_env_vars" {
  description = "Environment variables for the pipeline cluster's driver and workers"
  type        = map(string)
  default     = {}
}

variable "cluster_log_volume_path" {
  description = "Unity Catalog volume path the cluster delivers its driver and worker logs to; null keeps them only on the cluster, where they go when it ends"
  type        = string
  default     = null
}

variable "autoscale" {
  description = "Whether to enable autoscaling for the pipeline cluster"
  type        = bool
  default     = false
}

# Enhanced autoscaling is only the default for pipelines created in the UI.
# Terraform edits an existing pipeline, which can otherwise stay on legacy
# cluster autoscaling, and that mode scales streaming workloads poorly.
variable "autoscale_mode" {
  description = "Autoscaling algorithm when autoscaling is enabled: ENHANCED or LEGACY"
  type        = string
  default     = "ENHANCED"

  validation {
    condition     = contains(["ENHANCED", "LEGACY"], var.autoscale_mode)
    error_message = "autoscale_mode must be ENHANCED or LEGACY."
  }
}

variable "min_workers" {
  description = "Minimum number of workers when autoscaling is enabled"
  type        = number
  default     = 1
}

variable "max_workers" {
  description = "Maximum number of workers when autoscaling is enabled"
  type        = number
  default     = 4
}

variable "num_workers" {
  description = "Fixed number of workers when autoscaling is disabled"
  type        = number
  default     = 1
}

variable "serverless" {
  description = "Whether to use serverless compute for the pipeline. If true, cluster block is omitted."
  type        = bool
  default     = false
}

variable "policy_id" {
  description = "Cluster policy ID to attach to the pipeline cluster"
  type        = string
  default     = null
}

variable "aws_attributes" {
  description = "Spot and on-demand placement for the pipeline cluster; null leaves the workspace defaults"
  type = object({
    availability           = string
    first_on_demand        = number
    zone_id                = string
    spot_bid_price_percent = number
  })
  default = null
}

variable "log_level" {
  description = "Log level for the pipeline"
  type        = string
  default     = "INFO"
  validation {
    condition     = contains(["INFO", "WARN", "ERROR", "DEBUG"], var.log_level)
    error_message = "Log level must be one of: INFO, WARN, ERROR, DEBUG."
  }
}

variable "catalog_name" {
  description = "Name of the Databricks catalog to use for the pipeline"
  type        = string
}

variable "run_as" {
  description = "Configuration for the user or service principal to run the pipeline as"
  type = object({
    service_principal_name = optional(string)
    user_name              = optional(string)
  })
  default = null

  validation {
    condition = var.run_as == null || (
      (var.run_as.service_principal_name != null && var.run_as.user_name == null) ||
      (var.run_as.service_principal_name == null && var.run_as.user_name != null)
    )
    error_message = "Either service_principal_name or user_name must be specified, but not both."
  }
}

variable "permissions" {
  description = "List of permissions to grant on the pipeline. Each object should have principal_application_id and permission_level."
  type = list(object({
    principal_application_id = string
    permission_level         = string
  }))
  default = []

  validation {
    condition = alltrue([
      for p in var.permissions : contains(["CAN_VIEW", "CAN_RUN", "CAN_MANAGE", "IS_OWNER"], p.permission_level)
    ])
    error_message = "permission_level must be one of: CAN_VIEW, CAN_RUN, CAN_MANAGE, IS_OWNER"
  }
}

variable "environment_dependencies" {
  description = "Library specs installed into a serverless pipeline's environment, e.g. workspace wheel paths. Serverless pipelines have no cluster, so cluster-policy libraries never reach them."
  type        = list(string)
  default     = []

  validation {
    condition     = length(var.environment_dependencies) == 0 || var.serverless
    error_message = "environment_dependencies applies to serverless pipelines only; non-serverless pipelines install libraries through their cluster policy."
  }
}
