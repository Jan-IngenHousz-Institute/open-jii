variable "environment" {
  description = "Deployment environment (dev, prod)"
  type        = string
}

variable "site_bucket_id" {
  description = "Public bucket the status page is served from; the publisher writes its data/status.json"
  type        = string
}

variable "site_bucket_arn" {
  description = "ARN of the public site bucket"
  type        = string
}

variable "state_bucket_id" {
  description = "Private bucket holding the publisher's running history"
  type        = string
}

variable "state_bucket_arn" {
  description = "ARN of the state bucket"
  type        = string
}

variable "web_url" {
  description = "Public https URL of a web app page that reads nothing from the backend, which the website check requests with a fresh query string each minute"
  type        = string
}

variable "api_health_url" {
  description = "Public https URL of the backend's health endpoint"
  type        = string
}

variable "load_balancer_arn" {
  description = "Backend ALB ARN, from which the CloudWatch LoadBalancer dimension is derived"
  type        = string
}

variable "web_distribution_id" {
  description = "CloudFront distribution serving the web app"
  type        = string
}

variable "kinesis_stream_name" {
  description = "Ingest stream whose metrics the data intake check reads"
  type        = string
}

variable "contentful_secret_arn" {
  description = "Secret holding CONTENTFUL_SPACE_ID and CONTENTFUL_ACCESS_TOKEN, which the incident read uses"
  type        = string
}

variable "page_url" {
  description = "Public https URL of the status page, which published events link to"
  type        = string
}

variable "pipeline_quiet_hours" {
  description = "Where the always-on pipelines stop on a schedule: the weekday hour they stop, and the hour of the next working day by which they have started and caught up. Between the two, and over the weekend, data delivery and macro processing are not judged late, stalled or backlogged."
  type = object({
    from_hour  = number
    until_hour = number
    timezone   = string
  })
  default = null
}

variable "heartbeat_quiet_hours" {
  description = "Where the heartbeat export stops for the night: the hour it has stopped by, and the hour of the next morning by which it has run again. Between the two, every day, a silent collector is not judged against data delivery."
  type = object({
    from_hour  = number
    until_hour = number
    timezone   = string
  })
  default = null
}

variable "log_retention_days" {
  description = "CloudWatch log retention for the status publisher's log group"
  type        = number
  default     = 30
}
