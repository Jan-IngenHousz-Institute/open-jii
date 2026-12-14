provider "aws" {
  alias  = "lab_edge"
  region = "us-east-1"
}

# Keep 1 ACU until the owner approves raising the ceiling for the import rehearsal.
variable "aurora_max_capacity" {
  type        = number
  default     = 1
  description = "Upper limit in ACUs for the shared platform and Lab writer."
}

variable "lab_runtime_generation" {
  type        = string
  default     = "initial"
  description = "Change only during a paired runtime password rotation."
}

variable "lab_privacy_uploader_arn" {
  type        = string
  default     = null
  description = "Approved human manifest upload role in this account."
}

variable "lab_stage" {
  type    = string
  default = "off"
  validation {
    condition     = contains(["off", "prepare", "imported", "handoff", "live"], var.lab_stage)
    error_message = "Use the reviewed Lab cutover stages."
  }
}

variable "lab_rollback" {
  type    = bool
  default = false
  validation {
    condition     = !var.lab_rollback || contains(["handoff", "imported"], var.lab_stage)
    error_message = "Record rollback only on a reverse DNS step."
  }
}

variable "lab_import_version" {
  type    = number
  default = 0
  validation {
    condition = contains(["imported", "handoff", "live"], var.lab_stage) ? (
      var.lab_import_version > 0 && floor(var.lab_import_version) == var.lab_import_version
    ) : var.lab_import_version == 0
    error_message = "Pin the owner-approved import parameter version from imported onward."
  }
}

variable "lab_telemetry" {
  type    = bool
  default = false
}

variable "lab_allow_search_indexing" {
  type    = bool
  default = false
}

variable "lab_notifications" {
  type    = bool
  default = false
}

module "lab" {
  count          = var.lab_stage == "off" ? 0 : 1
  stage          = var.lab_stage
  analytics_edge = module.opennext.analytics_edge
  production = {
    analytics_key         = var.lab_analytics ? var.posthog_key : ""
    allow_search_indexing = var.lab_stage == "live" && var.lab_allow_search_indexing
    import_version        = var.lab_import_version
    rollback              = var.lab_rollback
    github_only           = false
    domain_active         = local.lab_aliases
    imported              = contains(["imported", "handoff", "live"], var.lab_stage)
    telemetry             = var.lab_telemetry
    notifications         = var.lab_stage == "live" && var.lab_notifications
    mail_identity         = module.ses.domain_identity_arn
    sender                = "notifications@mail.${var.domain_name}"
  }
  source = "../../modules/lab"
  providers = {
    aws      = aws
    aws.edge = aws.lab_edge
  }
  environment = var.environment
  platform = {
    region      = var.aws_region
    account     = data.aws_caller_identity.current.account_id
    domain      = module.route53.environment_domain
    zone_id     = local.lab_aliases ? data.aws_route53_records.lab_parent[0].zone_id : module.route53.route53_zone_id
    vpc_id      = module.vpc.vpc_id
    subnets     = module.vpc.private_subnets
    alb_sg      = module.vpc.alb_security_group_id
    db_sg       = module.vpc.aurora_security_group_id
    db_host     = module.aurora_db.cluster_endpoint
    db_name     = module.aurora_db.database_name
    deploy_role = data.aws_iam_role.github_actions_deploy.arn
  }
  runner = {
    cluster        = module.migration_runner_ecs.ecs_cluster_name
    image          = module.migration_runner_ecr.repository_url
    security_group = module.vpc.migration_task_security_group_id
    execution_role = module.migration_runner_ecs.ecs_execution_role_arn
    task_role      = module.migration_runner_ecs.ecs_task_role_arn
    logs           = module.migration_runner_ecs.cloudwatch_log_group_name
    master         = nonsensitive(module.aurora_db.master_user_secret_arn)
  }
  privacy_uploader_arn = var.lab_privacy_uploader_arn
  runtime_generation   = var.lab_runtime_generation
  seed_gate            = jsonencode(jsondecode(file("${path.module}/seeds-gate.json")))
}

variable "analytics_recording_gate" {
  type    = bool
  default = false
}

variable "lab_analytics" {
  type    = bool
  default = false
  validation {
    condition     = !var.lab_analytics || (var.lab_stage == "live" && var.analytics_recording_gate)
    error_message = "Lab analytics requires live production with the recording gate enabled."
  }
}
