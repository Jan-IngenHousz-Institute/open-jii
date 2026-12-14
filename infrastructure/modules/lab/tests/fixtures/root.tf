terraform {
  required_providers {
    aws    = { source = "hashicorp/aws" }
    random = { source = "hashicorp/random" }
  }
}
variable "posthog_key" { default = "phc_fixture" }
variable "environment" { type = string }
variable "domain_name" { default = "openjii.org" }
variable "aws_region" { default = "eu-central-1" }
data "aws_caller_identity" "current" {}
data "aws_iam_role" "github_actions_deploy" { name = "GithubActionsDeployAccess" }
module "route53" { source = "./platform" }
module "vpc" { source = "./platform" }
module "aurora_db" { source = "./platform" }
module "migration_runner_ecs" { source = "./platform" }
module "migration_runner_ecr" { source = "./platform" }
module "ses" { source = "./platform" }

module "opennext" {
  source         = "../../modules/analytics-edge"
  project_name   = "open-jii"
  deployment     = var.environment
  environment    = var.environment
  recording_gate = var.analytics_recording_gate
}
