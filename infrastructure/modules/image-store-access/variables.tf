variable "environment" {
  description = "Environment name (dev/prod)"
  type        = string
}

variable "bucket_arn" {
  description = "ARN of the bucket that holds uploaded images"
  type        = string
}

variable "distribution_arn" {
  description = "ARN of the CloudFront distribution that serves the bucket"
  type        = string
}
