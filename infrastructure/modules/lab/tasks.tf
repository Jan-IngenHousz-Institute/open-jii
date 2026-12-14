resource "aws_iam_role_policy" "provision" {
  role = basename(var.runner.execution_role)
  name = "lab-owner-injection"
  policy = jsonencode({ Version = "2012-10-17", Statement = [
    { Effect = "Allow", Action = "secretsmanager:GetSecretValue", Resource = local.owner }
  ] })
}

# The platform runner executes fixed code. No Lab image sees DB_CREDENTIALS.
resource "aws_ecs_task_definition" "provision" {
  family                   = "db-migration-runner-lab-${var.environment}"
  network_mode             = "awsvpc"
  requires_compatibilities = ["FARGATE"]
  cpu                      = "256"
  memory                   = "512"
  execution_role_arn       = var.runner.execution_role
  task_role_arn            = var.runner.task_role
  container_definitions = jsonencode([{
    name       = "provision"
    image      = var.runner.image
    entryPoint = ["/sbin/tini", "--", "node", "--input-type=commonjs", "-e", file("${path.module}/provision.cjs"), "provision"]
    command    = []
    environment = [
      { name = "DB_HOST", value = var.platform.db_host },
      { name = "DB_NAME", value = var.platform.db_name }
    ]
    secrets = [
      { name = "DB_CREDENTIALS", valueFrom = var.runner.master },
      { name = "LAB_OWNER", valueFrom = local.owner }
    ]
    logConfiguration = {
      logDriver = "awslogs"
      options = {
        awslogs-group         = var.runner.logs
        awslogs-region        = var.platform.region
        awslogs-stream-prefix = "lab-provision"
      }
    }
  }])
  tags = local.tags
}

locals {
  trust = jsonencode({ Version = "2012-10-17", Statement = [{
    Effect    = "Allow", Principal = { Service = "ecs-tasks.amazonaws.com" }, Action = "sts:AssumeRole"
    Condition = { StringEquals = { "aws:SourceAccount" = var.platform.account } }
  }] })
  offline = merge(local.db, local.identity, { DB_USER = "instrument_tracking", DB_SECRET_ARN = local.owner })
  # Only bootstrap needs the configured provider credentials among these jobs.
  restricted = merge(local.offline, { AUTH_PROVIDERS = "openjii" })
  jobs = {
    migrate = {
      environment = local.restricted
      secrets     = { DB_RUNTIME_PASSWORD = "${local.runtime}:password::" }
    }
    bootstrap = {
      environment = local.offline
      secrets     = local.access
    }
    privacy = {
      environment = merge(local.restricted, local.manifest_env)
      secrets     = {}
    }
  }
}

resource "aws_iam_role" "offline" {
  for_each           = toset(["task", "migration-execution", "execution"])
  name               = "${local.name}-${each.key}"
  assume_role_policy = local.trust
  tags               = local.tags
}

resource "aws_iam_role_policy_attachment" "pull" {
  role       = aws_iam_role.offline["migration-execution"].name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AmazonECSTaskExecutionRolePolicy"
}

resource "aws_iam_role_policy" "inject" {
  role = aws_iam_role.offline["migration-execution"].name
  policy = jsonencode({ Version = "2012-10-17", Statement = [{
    Effect   = "Allow", Action = "secretsmanager:GetSecretValue"
    Resource = concat([local.runtime, aws_secretsmanager_secret.external["access"].arn], local.prod ? [aws_secretsmanager_secret.external["github"].arn] : [])
  }] })
}

resource "aws_iam_role_policy" "owner" {
  for_each = toset(["task", "execution"])
  role     = aws_iam_role.offline[each.key].name
  policy = jsonencode({ Version = "2012-10-17", Statement = [{
    Effect = "Allow", Action = "secretsmanager:GetSecretValue", Resource = local.owner
  }] })
}

resource "aws_ecs_task_definition" "job" {
  for_each                 = local.jobs
  family                   = "${local.name}-${each.key}"
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = "512"
  memory                   = "1024"
  execution_role_arn       = aws_iam_role.offline["migration-execution"].arn
  task_role_arn            = aws_iam_role.offline[each.key == "privacy" ? "task" : "execution"].arn
  container_definitions = jsonencode([{
    name        = each.key
    image       = module.ecr.repository_url
    entryPoint  = ["/sbin/tini", "--", "node", "scripts/${each.key}.mjs"]
    command     = each.key == "privacy" ? ["invalid-operation"] : []
    environment = [for k, v in each.value.environment : { name = k, value = v }]
    secrets     = [for k, v in each.value.secrets : { name = k, valueFrom = v }]
    logConfiguration = {
      logDriver = "awslogs"
      options = {
        awslogs-group         = module.runtime.cloudwatch_log_group_name
        awslogs-region        = var.platform.region
        awslogs-stream-prefix = each.key
      }
    }
  }])
  tags = local.tags
}

resource "aws_ssm_parameter" "config" {
  name = "/lab/${var.environment}/deployment"
  type = "String"
  value = jsonencode({
    stage         = var.stage
    importVersion = var.production.import_version
    rollback      = var.production.rollback
    cluster       = module.runtime.ecs_cluster_name
    service       = aws_ecs_service.app.name
    repository    = module.ecr.repository_name
    runner        = var.runner.cluster
    runner_sg     = var.runner.security_group
    subnets       = var.platform.subnets
    sg            = aws_security_group.app.id
    db_sg         = var.platform.db_sg
    url           = "https://${local.host}"
    active        = local.active
    imported      = !local.prod || var.production.imported
    telemetry     = local.telemetry
    alb           = module.alb.alb_dns_name
    distribution  = aws_cloudfront_distribution.app.id
    tasks = merge({ for k, v in aws_ecs_task_definition.job : k => v.arn }, {
      web       = module.runtime.ecs_task_definition_arn
      provision = aws_ecs_task_definition.provision.arn
    })
  })
  tags = local.tags
}

output "repository" { value = module.ecr.repository_name }
