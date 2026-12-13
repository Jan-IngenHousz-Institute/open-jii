output "environment_domain" { value = "openjii.org" }
output "route53_zone_id" { value = "mock" }
output "vpc_id" { value = "mock" }
output "private_subnets" { value = [] }
output "alb_security_group_id" { value = "mock" }
output "aurora_security_group_id" { value = "mock" }
output "migration_task_security_group_id" { value = "mock" }
output "cluster_endpoint" { value = "localhost" }
output "database_name" { value = "mock" }
output "master_user_secret_arn" {
  value     = "mock"
  sensitive = true
}
output "repository_url" { value = "mock" }
output "ecs_cluster_name" { value = "mock" }
output "ecs_execution_role_arn" { value = "arn:aws:iam::123456789012:role/db-migration-runner-ecs-execution-role-prod" }
output "ecs_task_role_arn" { value = "arn:aws:iam::123456789012:role/ecs-task-role-db-migration-runner-prod" }
output "cloudwatch_log_group_name" { value = "mock" }
output "domain_identity_arn" { value = "mock" }
