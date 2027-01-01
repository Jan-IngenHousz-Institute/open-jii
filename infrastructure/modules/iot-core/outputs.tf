output "iot_policy_names" {
  description = "Names of the IoT policies attached to each authenticated Cognito identity (one per channel)"
  value       = [for policy in aws_iot_policy.iot_policy : policy.name]
}


output "iot_topic_rule_names" {
  description = "Names of the IoT Topic Rules"
  value       = [for rule in aws_iot_topic_rule.iot_rules : rule.name]
}

output "device_thing_type_name" {
  description = "Name of the IoT Thing type applied to platform-managed devices"
  value       = aws_iot_thing_type.device.name
}

output "device_thing_group_name" {
  description = "Name of the IoT Thing group that holds all platform-managed devices"
  value       = aws_iot_thing_group.managed_devices.name
}

output "iot_kinesis_role_arn" {
  description = "ARN of the IoT Kinesis IAM Role"
  value       = aws_iam_role.iot_kinesis_role.arn
}

output "backend_s3_presign_policy_arn" {
  description = "ARN of the IAM policy that allows the backend ECS task role to generate pre-signed S3 PutObject URLs for large IoT payloads"
  value       = aws_iam_policy.backend_s3_presign.arn
}

output "backend_device_jobs_policy_arn" {
  description = "ARN of the IAM policy that allows the backend ECS task role to run device jobs and store firmware images (null when enable_firmware_jobs is false)"
  value       = var.enable_firmware_jobs ? aws_iam_policy.backend_device_jobs[0].arn : null
}

output "databricks_large_iot_read_policy_arn" {
  description = "ARN of the IAM policy granting the Databricks storage-credential role read access to the large-iot bucket (null when large_iot_bucket_arn is unset)"
  value       = var.large_iot_bucket_arn != "" ? aws_iam_policy.databricks_large_iot_read[0].arn : null
}

output "databricks_device_lifecycle_read_policy_arn" {
  description = "ARN of the IAM policy granting the Databricks storage-credential role read access to the raw archive's device-lifecycle-events prefix (null when disabled)"
  value       = var.enable_databricks_lifecycle_read ? aws_iam_policy.databricks_device_lifecycle_read[0].arn : null
}

output "jobs_policy_name" {
  description = "Name of the IoT policy granting a device access to its own AWS IoT Jobs topics"
  value       = aws_iot_policy.jobs.name
}

output "jobs_presign_role_arn" {
  description = "ARN of the role AWS IoT Jobs assumes to presign firmware objects (null when enable_firmware_jobs is false)"
  value       = var.enable_firmware_jobs ? aws_iam_role.jobs_presign[0].arn : null
}

output "payload_samples_log_group_name" {
  description = "Log group holding the sampled ingest messages"
  value       = aws_cloudwatch_log_group.payload_samples.name
}
