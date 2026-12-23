output "backend_write_policy_arn" {
  description = "Attach to the backend ECS task role so it can store, list and delete images and invalidate their CDN copies"
  value       = aws_iam_policy.backend_write.arn
}
