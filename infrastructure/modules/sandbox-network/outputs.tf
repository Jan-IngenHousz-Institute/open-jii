output "vpc_id" {
  description = "ID of the network"
  value       = aws_vpc.this.id
}

# Whatever runs untrusted code takes its subnets from here, so it starts only once the DNS firewall,
# the logs and the endpoints are in place.
output "subnet_ids" {
  description = "Subnets with no route to the internet"
  value       = aws_subnet.this[*].id

  depends_on = [
    aws_route_table_association.this,
    aws_route53_resolver_firewall_rule_group_association.this,
    aws_route53_resolver_firewall_config.this,
    aws_route53_resolver_query_log_config_association.this,
    aws_security_group_rule.client_to_endpoints,
    aws_security_group_rule.endpoints_from_client,
    module.endpoints,
    module.flow_logs,
  ]
}

output "security_group_ids" {
  description = "Security group ID per client"
  value       = { for name, group in aws_security_group.client : name => group.id }
}

output "flow_log_group_name" {
  description = "Log group of the network's flow logs"
  value       = module.flow_logs.log_group_name
}

output "dns_log_group_name" {
  description = "Log group of the network's DNS queries"
  value       = aws_cloudwatch_log_group.dns.name
}
