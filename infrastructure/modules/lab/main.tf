locals {
  prod          = var.environment == "prod"
  name          = "jii-instrument-tracking-${var.environment}"
  host          = "lab.${var.platform.domain}"
  active        = !local.prod || var.production.domain_active
  analytics     = local.prod && var.stage == "live" && local.active && var.analytics_edge.recording_gate && var.production.analytics_key != ""
  indexing      = local.prod && local.active && var.production.allow_search_indexing
  telemetry     = local.prod && var.production.telemetry
  notifications = local.prod && var.production.notifications
  delivery      = local.prod ? local.notifications : var.development.notification_delivery == "enabled"
  tags          = { Environment = var.environment, Project = "open-jii", Component = "lab" }
  prefix        = "jii/instrument-tracking/${var.environment}"
}

module "ecr" {
  source          = "../ecr"
  repository_name = local.name
  service_name    = "lab"
  environment     = var.environment
  aws_region      = var.platform.region
  ci_cd_role_arn  = var.platform.deploy_role
  encryption_type = "KMS"
  tags            = local.tags
}

resource "aws_security_group" "app" {
  name   = "${local.name}-app"
  vpc_id = var.platform.vpc_id
  tags   = local.tags
}

resource "aws_vpc_security_group_ingress_rule" "app" {
  security_group_id            = aws_security_group.app.id
  referenced_security_group_id = var.platform.alb_sg
  ip_protocol                  = "tcp"
  from_port                    = 3000
  to_port                      = 3000
}

resource "aws_vpc_security_group_egress_rule" "https" {
  security_group_id = aws_security_group.app.id
  cidr_ipv4         = "0.0.0.0/0"
  ip_protocol       = "tcp"
  from_port         = 443
  to_port           = 443
}

resource "aws_vpc_security_group_egress_rule" "db" {
  security_group_id            = aws_security_group.app.id
  referenced_security_group_id = var.platform.db_sg
  ip_protocol                  = "tcp"
  from_port                    = 5432
  to_port                      = 5432
}

resource "aws_security_group_rule" "database" {
  type                     = "ingress"
  security_group_id        = var.platform.db_sg
  source_security_group_id = aws_security_group.app.id
  protocol                 = "tcp"
  from_port                = 5432
  to_port                  = 5432
}

resource "random_password" "credential" {
  for_each = toset(["owner", "runtime", "signing"])
  length   = 64
  special  = false
  keepers  = each.key == "runtime" ? { generation = var.runtime_generation } : {}
}

module "credential" {
  source   = "../secrets-manager"
  for_each = toset(["owner", "runtime", "signing"])
  name     = "${local.prefix}/${each.key}"
  secret_string = each.key == "signing" ? random_password.credential[each.key].result : jsonencode({
    username = each.key == "runtime" ? "equipment_runtime" : "instrument_tracking"
    password = random_password.credential[each.key].result
  })
  tags = local.tags
}

# Populate these outside OpenTofu. Dev has neither a GitHub nor a lakehouse secret.
resource "aws_secretsmanager_secret" "external" {
  for_each = toset(concat(["access"], local.prod ? ["github", "notification-encryption-key", "databricks"] : []))
  name     = "${local.prefix}/${each.key}"
  tags     = local.tags
  lifecycle { prevent_destroy = true }
}

locals {
  owner   = nonsensitive(module.credential["owner"].secret_arn)
  runtime = nonsensitive(module.credential["runtime"].secret_arn)
  db = {
    DB_HOST = var.platform.db_host
    DB_PORT = "5432"
    DB_NAME = "instrument_tracking"
    DB_SSL  = "true"
  }
  identity = {
    BETTER_AUTH_URL        = "https://${local.host}"
    LAB_ENVIRONMENT        = var.environment
    AUTH_PROVIDERS         = local.prod ? (var.production.github_only ? "github" : "github,openjii") : "openjii"
    OPENJII_ADMIN_ORG_ID   = local.prod ? "1beb5413-3b39-4d16-81b9-87ea686dfb45" : "2ec3531a-d938-408b-ab77-6cd47ad86e59"
    OPENJII_AUTH_URL       = "https://api.${var.platform.domain}/api/v1/auth"
    OPENJII_LOGIN_URL      = "https://${var.platform.domain}/login"
    OPENJII_SESSION_COOKIE = "__Secure-better-auth.${var.environment}.session_token"
  }
  access = merge({
    for key in ["BOOTSTRAP_ADMIN_EMAILS", "OPENJII_REQUIRED_ORG_ID", "OPEN_ACCESS"] :
    key => "${aws_secretsmanager_secret.external["access"].arn}:${key}::"
    }, local.prod ? {
    for key in ["AUTH_GITHUB_CLIENT_ID", "AUTH_GITHUB_CLIENT_SECRET", "AUTH_GITHUB_ALLOWED_IDS", "AUTH_GITHUB_BOOTSTRAP_ADMIN_IDS"] :
    key => "${aws_secretsmanager_secret.external["github"].arn}:${key}::"
  } : {})
  web = merge(local.db, local.identity, {
    DB_USER                      = "equipment_runtime"
    DB_SECRET_ARN                = local.runtime
    DB_CREDENTIAL_GENERATION     = var.runtime_generation
    DB_IDLE_TIMEOUT_SECONDS      = "60"
    SEEDS_PILOT                  = var.seed_gate
    ALLOW_SEARCH_INDEXING        = tostring(local.indexing)
    SYNC_INTERVAL_MINUTES        = local.telemetry ? "180" : "0"
    TELEMETRY_SOURCE             = local.prod ? (local.telemetry ? "databricks" : "disabled") : var.development.telemetry_source
    NOTIFICATIONS_DELIVERY       = local.delivery ? "enabled" : "disabled"
    NOTIFICATIONS_EMAIL_ADAPTER  = local.notifications ? "ses" : "disabled"
    NOTIFICATIONS_RETENTION_DAYS = "90"
    }, local.analytics ? { POSTHOG_KEY = var.production.analytics_key } : {},
    local.telemetry ? { TELEMETRY_FLEET_SCOPE = "prod" } : {},
  local.notifications ? { NOTIFICATIONS_EMAIL_FROM = var.production.sender } : {})
  web_secrets = merge(local.access, {
    BETTER_AUTH_SECRET = nonsensitive(module.credential["signing"].secret_arn)
    }, local.telemetry ? {
    for key in ["host", "http_path", "client_id", "client_secret"] :
    "DATABRICKS_${upper(key)}" => "${aws_secretsmanager_secret.external["databricks"].arn}:${key}::"
    } : {}, local.delivery ? {
    NOTIFICATIONS_ENCRYPTION_KEY = local.prod ? aws_secretsmanager_secret.external["notification-encryption-key"].arn : "${aws_secretsmanager_secret.external["access"].arn}:NOTIFICATIONS_ENCRYPTION_KEY::"
  } : {})
}

module "runtime" {
  source                     = "../ecs"
  environment                = var.environment
  region                     = var.platform.region
  service_name               = "lab"
  repository_url             = module.ecr.repository_url
  repository_arn             = module.ecr.repository_arn
  vpc_id                     = var.platform.vpc_id
  security_groups            = [aws_security_group.app.id]
  subnets                    = var.platform.subnets
  create_ecs_service         = false
  enable_autoscaling         = false
  cpu                        = 512
  memory                     = 1024
  container_cpu              = 512
  container_memory           = 1024
  container_port             = 3000
  health_check_path          = "/api/live"
  container_healthcheck_host = "127.0.0.1"
  environment_variables      = [for k, v in local.web : { name = k, value = v }]
  secrets                    = [for k, v in local.web_secrets : { name = k, valueFrom = v }]
  tags                       = local.tags
}

resource "aws_iam_role_policy" "runtime" {
  role = basename(module.runtime.ecs_task_role_arn)
  policy = jsonencode({ Version = "2012-10-17", Statement = concat([
    { Effect = "Allow", Action = "secretsmanager:GetSecretValue", Resource = local.runtime }
    ], local.notifications ? [{
      Effect    = "Allow", Action = "ses:SendEmail", Resource = var.production.mail_identity
      Condition = { StringEquals = { "ses:FromAddress" = var.production.sender } }
  }] : []) })
}

# The release job supplies the first digest and starts the service after migration.
resource "aws_ecs_service" "app" {
  name                              = "lab-${var.environment}"
  cluster                           = module.runtime.ecs_cluster_arn
  task_definition                   = module.runtime.ecs_task_definition_arn
  desired_count                     = 0
  launch_type                       = "FARGATE"
  health_check_grace_period_seconds = 120
  deployment_circuit_breaker {
    enable   = true
    rollback = true
  }
  network_configuration {
    subnets          = var.platform.subnets
    security_groups  = [aws_security_group.app.id]
    assign_public_ip = false
  }
  load_balancer {
    target_group_arn = module.alb.target_group_arn
    container_name   = "lab"
    container_port   = 3000
  }
  tags = local.tags
  lifecycle { ignore_changes = [desired_count, task_definition] }
  depends_on = [module.alb]
}
