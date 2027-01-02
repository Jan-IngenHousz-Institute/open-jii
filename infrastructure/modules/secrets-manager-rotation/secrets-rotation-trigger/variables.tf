variable "environment" {
  description = "Environment name (e.g., dev, staging, prod)"
  type        = string
  default     = "dev"
}

variable "region" {
  description = "AWS region"
  type        = string
}

variable "ecs_cluster_name" {
  description = "ECS cluster name"
  type        = string
}

variable "ecs_service_name" {
  description = "ECS service name"
  type        = string
}

variable "secret_arn" {
  description = "Name of the Secrets Manager secret to monitor for rotation"
  type        = string
}

variable "log_retention_days" {
  description = "CloudWatch log retention for the force-deployment Lambda's logs"
  type        = number
  default     = 30
}

variable "lambda_role_name" {
  description = "Name of the Lambda's IAM role. IAM names are account-wide, so two environments in one account need different ones"
  type        = string
  default     = "secrets-rotation-lambda-role"
}
