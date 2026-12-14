output "role_arn" {
  description = "ARN of the IAM role Databricks assumes to run the workspace"
  value       = aws_iam_role.cross_account_role.arn
}

output "kinesis_credential_id" {
  description = "ID of the workspace's Kinesis credential, or null without one"
  value       = var.kinesis_role_arn != null && var.kinesis_role_name != null ? databricks_credential.kinesis[0].id : null
  sensitive   = true
}
