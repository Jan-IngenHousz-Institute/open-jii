mock_provider "aws" {
  mock_resource "aws_acm_certificate" {
    defaults = {
      arn                       = "arn:aws:acm:eu-central-1:123456789012:certificate/mock"
      domain_validation_options = [{ domain_name = "lab.dev.openjii.org", resource_record_name = "_mock.lab.dev.openjii.org", resource_record_type = "CNAME", resource_record_value = "mock" }]
    }
  }
  mock_resource "aws_iam_role" { defaults = { arn = "arn:aws:iam::123456789012:role/ecs-task-role-lab-dev" } }
  mock_resource "aws_secretsmanager_secret" { defaults = { arn = "arn:aws:secretsmanager:eu-central-1:123456789012:secret:lab" } }
  mock_resource "aws_lb" { defaults = { arn = "arn:aws:elasticloadbalancing:eu-central-1:123456789012:loadbalancer/app/lab-alb/mock" } }
  mock_resource "aws_lb_target_group" { defaults = { arn = "arn:aws:elasticloadbalancing:eu-central-1:123456789012:targetgroup/lab-tg/mock" } }
  mock_resource "aws_cloudfront_function" { defaults = { arn = "arn:aws:cloudfront::123456789012:function/mock" } }
  mock_resource "aws_kms_key" { defaults = { arn = "arn:aws:kms:eu-central-1:123456789012:key/mock" } }
}
mock_provider "aws" {
  alias = "edge"
  mock_resource "aws_acm_certificate" { defaults = { arn = "arn:aws:acm:us-east-1:123456789012:certificate/mock" } }
  mock_resource "aws_cloudwatch_log_group" { defaults = { arn = "arn:aws:logs:us-east-1:123456789012:log-group:aws-waf-logs-mock" } }
  mock_resource "aws_wafv2_web_acl" { defaults = { arn = "arn:aws:wafv2:us-east-1:123456789012:global/webacl/lab/mock" } }
}
mock_provider "random" {}

# Same placeholder account as the WAF module's provider mocks.
variables {
  environment = "dev"
  seed_gate   = "{\"mode\":\"closed\"}"
  platform = {
    account     = "123456789012"
    region      = "eu-central-1"
    domain      = "dev.openjii.org"
    zone_id     = "mock"
    vpc_id      = "vpc-mock"
    subnets     = ["subnet-a", "subnet-b"]
    alb_sg      = "sg-alb"
    db_sg       = "sg-db"
    db_host     = "localhost"
    db_name     = "openjii_dev_db"
    deploy_role = "arn:aws:iam::123456789012:role/GithubActionsDeployAccess"
  }
  runner = {
    cluster        = "db-migration-runner-cluster-dev"
    image          = "db-migration-runner-ecr"
    security_group = "sg-migration"
    execution_role = "arn:aws:iam::123456789012:role/db-migration-runner-ecs-execution-role-dev"
    task_role      = "arn:aws:iam::123456789012:role/ecs-task-role-db-migration-runner-dev"
    logs           = "/aws/ecs/db-migration-runner-dev"
    master         = "arn:aws:secretsmanager:eu-central-1:123456789012:secret:mock"
  }
}

run "dev" {
  command = plan
  assert {
    condition     = local.web.AUTH_PROVIDERS == "openjii" && local.web.OPENJII_ADMIN_ORG_ID == "2ec3531a-d938-408b-ab77-6cd47ad86e59" && local.web.OPENJII_SESSION_COOKIE == "__Secure-better-auth.dev.session_token" && local.web.BETTER_AUTH_URL == "https://lab.dev.openjii.org"
    error_message = "Dev must use the dev session and JII-testing membership."
  }
  assert {
    condition     = keys(aws_secretsmanager_secret.external) == ["access"] && local.web.TELEMETRY_SOURCE == "disabled" && local.web.SYNC_INTERVAL_MINUTES == "0" && local.web.NOTIFICATIONS_DELIVERY == "disabled" && length([for k in keys(local.web_secrets) : k if startswith(k, "DATABRICKS_")]) == 0
    error_message = "Dev cannot provision or read telemetry credentials or run background workers."
  }
  assert {
    condition     = local.web.DB_USER == "equipment_runtime" && local.offline.DB_USER == "instrument_tracking" && length(local.jobs.privacy.secrets) == 0 && !contains(keys(local.web_secrets), "DB_RUNTIME_PASSWORD") && !contains(keys(local.web_secrets), "DB_CREDENTIALS") && aws_ecs_service.app.desired_count == 0
    error_message = "Keep owner access offline and the service stopped before first migration."
  }
  assert {
    condition     = length(aws_route53_record.lab) == 2 && aws_cloudfront_cache_policy.build_files.min_ttl == 0 && !one(aws_s3_bucket_server_side_encryption_configuration.privacy_manifests.rule).bucket_key_enabled
    error_message = "The dev aliases, cache policy and per-object KMS context must be retained."
  }
}

run "no_dev_telemetry" {
  command = plan
  variables { production = { telemetry = true, imported = true, domain_active = true } }
  expect_failures = [var.production]
}
