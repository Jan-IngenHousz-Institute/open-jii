variable "aws_region" {
  description = "AWS region of the workspace"
  type        = string
}

variable "environment" {
  description = "Deployment environment, such as dev or prod"
  type        = string
}

variable "databricks_account_id" {
  description = "Databricks account ID"
  type        = string
  sensitive   = true
}

variable "bucket_name" {
  description = "Name of the workspace's root S3 bucket"
  type        = string
}

variable "crossaccount_role_arn" {
  description = "ARN of the IAM role Databricks assumes to run the workspace's compute"
  type        = string
}

variable "vpc_id" {
  description = "ID of the VPC the workspace's compute runs in"
  type        = string
}

variable "private_subnets" {
  description = "IDs of the private subnets the workspace's compute runs in, in the order the network configuration holds them"
  type        = list(string)
}

variable "sg_id" {
  description = "ID of the security group for the workspace's compute"
  type        = string
}

variable "principal_ids" {
  description = "Account principals, by a stable name, to give USER access to the workspace, as their numeric Databricks IDs"
  type        = map(string)
  default     = {}
}
