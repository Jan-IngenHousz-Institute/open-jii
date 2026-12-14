terraform {
  required_providers {
    aws = {
      source                = "hashicorp/aws"
      configuration_aliases = [aws.edge]
    }
    random = { source = "hashicorp/random" }
  }
}

variable "stage" {
  type    = string
  default = "prepare"
}

variable "environment" {
  type = string
  validation {
    condition     = contains(["dev", "prod"], var.environment)
    error_message = "Lab requires dev or prod."
  }
}

variable "platform" {
  type = object({
    region      = string
    account     = string
    domain      = string
    zone_id     = string
    vpc_id      = string
    subnets     = list(string)
    alb_sg      = string
    db_sg       = string
    db_host     = string
    db_name     = string
    deploy_role = string
  })
}

variable "runner" {
  type = object({
    cluster        = string
    image          = string
    security_group = string
    execution_role = string
    task_role      = string
    logs           = string
    master         = string
  })
}

variable "seed_gate" { type = string }

variable "runtime_generation" {
  type    = string
  default = "initial"
}

variable "privacy_uploader_arn" {
  description = "Existing human role approved to deposit manifests. Null denies uploads."
  type        = string
  default     = null
  validation {
    condition     = var.privacy_uploader_arn == null || (can(regex("^arn:aws:iam::${var.platform.account}:role/.+$", var.privacy_uploader_arn)) && var.privacy_uploader_arn != var.platform.deploy_role)
    error_message = "Select a separate human role in the destination account."
  }
}

variable "production" {
  description = "Reviewed production switches. Keep writes and domain handoff independent."
  type = object({
    analytics_key         = optional(string, "")
    allow_search_indexing = optional(bool, false)
    import_version        = optional(number, 0)
    rollback              = optional(bool, false)
    github_only           = optional(bool, false)
    domain_active         = optional(bool, false)
    imported              = optional(bool, false)
    telemetry             = optional(bool, false)
    notifications         = optional(bool, false)
    mail_identity         = optional(string)
    sender                = optional(string)
  })
  default = {}
  validation {
    condition     = (!var.production.domain_active || var.production.imported) && (!(var.production.notifications || var.production.telemetry) || (var.production.domain_active && var.environment == "prod")) && (!var.production.notifications || (var.production.mail_identity != null && var.production.sender != null))
    error_message = "Authorize the import before cutover, then enable production workers with their dependencies."
  }
}

variable "development" {
  type = object({
    notification_delivery = string
    telemetry_source      = string
  })
  default = { notification_delivery = "disabled", telemetry_source = "disabled" }
  validation {
    condition     = contains(["enabled", "disabled"], var.development.notification_delivery) && var.development.telemetry_source == "disabled"
    error_message = "Dev supports optional test delivery and no lakehouse."
  }
}

variable "analytics_edge" {
  description = "Shared OpenNext CloudFront routes and policy IDs."
  nullable    = false
  type = object({
    viewer_arn     = string
    request_id     = string
    response_id    = string
    recording_gate = bool
    routes = list(object({
      pattern  = string
      id       = string
      host     = string
      methods  = list(string)
      cache    = string
      compress = bool
    }))
  })
  validation {
    condition = try(
      [for route in var.analytics_edge.routes : route.pattern] == ["/ingest/static/*", "/ingest/*"] &&
      alltrue([for id in [var.analytics_edge.viewer_arn, var.analytics_edge.request_id] : length(id) > 0]) &&
      (var.analytics_edge.recording_gate ? length(var.analytics_edge.response_id) > 0 : var.analytics_edge.response_id == null), false
    )
    error_message = "Lab hosting requires both shared OpenNext ingest routes, the viewer, the request policy and the response policy when enforcing consent."
  }
}
