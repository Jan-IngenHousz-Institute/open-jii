variable "aws_region" {
  description = "AWS region of the network"
  type        = string
}

variable "environment" {
  description = "Environment name (e.g., dev, prod)"
  type        = string
}

variable "name" {
  description = "Name of the network, used in resource names (e.g., sandbox)"
  type        = string
}

variable "cidr_block" {
  description = "Address range of the network. Keep it clear of the platform network's 10.0.0.0/16, since AWS cannot peer overlapping ranges."
  type        = string
}

variable "subnet_bits" {
  description = "Extra bits that carve a subnet out of the range (e.g., a /20 with 4 bits gives /24 subnets)"
  type        = number
  default     = 4
}

variable "az_count" {
  description = "Number of Availability Zones, each with one subnet"
  type        = number
  default     = 2
}

variable "clients" {
  description = "What runs in the network. Each name gets a security group that reaches the interface endpoints and nothing else."
  type        = set(string)
}

variable "flow_log_name_prefix" {
  description = "Prefix of the flow logs' log group and role"
  type        = string
}

variable "log_retention_days" {
  description = "How long the flow logs and the DNS query logs are kept (days)"
  type        = number
  default     = 14
}

variable "tags" {
  description = "Additional tags applied to all resources"
  type        = map(string)
  default     = {}
}
