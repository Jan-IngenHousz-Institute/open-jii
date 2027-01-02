data "aws_availability_zones" "available" {}

locals {
  name = "open-jii-${var.name}-${var.environment}"

  tags = merge(var.tags, {
    Component = "${var.name}-network"
    Security  = "isolated"
  })

  # AWS returns firewall domains with a trailing dot, so a name written without one shows a change
  # on every plan.
  allowed_domains = [
    "*.${var.aws_region}.amazonaws.com.",
    "*.vpce.amazonaws.com.",
    "*.${var.aws_region}.compute.internal.",
  ]
}

# ---- Network: no internet gateway, no NAT gateway, no peering ----

resource "aws_vpc" "this" {
  cidr_block           = var.cidr_block
  enable_dns_support   = true
  enable_dns_hostnames = true

  tags = merge(local.tags, { Name = local.name })
}

# AWS gives every network a default group that lets its members reach each other. Managing it with no
# rules empties it.
resource "aws_default_security_group" "this" {
  vpc_id = aws_vpc.this.id

  tags = merge(local.tags, { Name = "${local.name}-default-unused" })
}

resource "aws_subnet" "this" {
  count = var.az_count

  vpc_id            = aws_vpc.this.id
  cidr_block        = cidrsubnet(var.cidr_block, var.subnet_bits, count.index)
  availability_zone = data.aws_availability_zones.available.names[count.index]

  tags = merge(local.tags, { Name = "${local.name}-${count.index}" })
}

resource "aws_route_table" "this" {
  vpc_id = aws_vpc.this.id

  tags = merge(local.tags, { Name = local.name })
}

resource "aws_route_table_association" "this" {
  count = var.az_count

  subnet_id      = aws_subnet.this[count.index].id
  route_table_id = aws_route_table.this.id
}

# ---- Security groups: each client reaches the endpoints and nothing else ----

resource "aws_security_group" "endpoints" {
  name        = "${var.environment}-${var.name}-endpoints-sg"
  description = "Interface endpoints of the ${var.name} network"
  vpc_id      = aws_vpc.this.id

  tags = merge(local.tags, { Name = "${var.environment}-${var.name}-endpoints-sg" })
}

# One group per client, so each can be cut off without the others.
resource "aws_security_group" "client" {
  for_each = var.clients

  name        = "${var.environment}-${each.key}-sg"
  description = "${each.key}: no inbound, HTTPS to the interface endpoints only"
  vpc_id      = aws_vpc.this.id

  tags = merge(local.tags, { Name = "${var.environment}-${each.key}-sg" })
}

resource "aws_security_group_rule" "client_to_endpoints" {
  for_each = var.clients

  type                     = "egress"
  from_port                = 443
  to_port                  = 443
  protocol                 = "tcp"
  source_security_group_id = aws_security_group.endpoints.id
  security_group_id        = aws_security_group.client[each.key].id
  description              = "HTTPS to the interface endpoints only"
}

resource "aws_security_group_rule" "endpoints_from_client" {
  for_each = var.clients

  type                     = "ingress"
  from_port                = 443
  to_port                  = 443
  protocol                 = "tcp"
  source_security_group_id = aws_security_group.client[each.key].id
  security_group_id        = aws_security_group.endpoints.id
  description              = "HTTPS from ${each.key}"
}

# ---- Endpoints: ECR and CloudWatch Logs, with the policies the platform network's own carry ----

module "endpoints" {
  source = "../vpc-endpoints"

  aws_region  = var.aws_region
  environment = var.environment
  name_prefix = "open-jii-${var.name}"

  vpc_id                  = aws_vpc.this.id
  private_route_table_ids = []
  public_route_table_ids  = []
  private_subnet_ids      = []
  security_group_ids      = [aws_security_group.endpoints.id]
  isolated_subnet_ids     = aws_subnet.this[*].id

  create_s3_endpoint      = false
  create_sts_endpoint     = false
  create_kinesis_endpoint = false
  create_ecr_api_endpoint = true
  create_ecr_dkr_endpoint = true
  create_logs_endpoint    = true
}

# ---- DNS: a security group does not filter lookups, so a firewall on the whole network does ----

resource "aws_route53_resolver_firewall_domain_list" "allowed" {
  name    = "${local.name}-allowed"
  domains = local.allowed_domains

  tags = local.tags
}

resource "aws_route53_resolver_firewall_domain_list" "all" {
  name    = "${local.name}-all"
  domains = ["*."]

  tags = local.tags
}

resource "aws_route53_resolver_firewall_rule_group" "this" {
  name = local.name

  tags = local.tags
}

resource "aws_route53_resolver_firewall_rule" "allow" {
  name                    = "allow-aws-names"
  action                  = "ALLOW"
  priority                = 100
  firewall_rule_group_id  = aws_route53_resolver_firewall_rule_group.this.id
  firewall_domain_list_id = aws_route53_resolver_firewall_domain_list.allowed.id
}

resource "aws_route53_resolver_firewall_rule" "block" {
  name                    = "block-every-other-name"
  action                  = "BLOCK"
  block_response          = "NXDOMAIN"
  priority                = 200
  firewall_rule_group_id  = aws_route53_resolver_firewall_rule_group.this.id
  firewall_domain_list_id = aws_route53_resolver_firewall_domain_list.all.id

  # Blocking first would refuse AWS names until the allow rule exists.
  depends_on = [aws_route53_resolver_firewall_rule.allow]
}

resource "aws_route53_resolver_firewall_rule_group_association" "this" {
  name                   = local.name
  firewall_rule_group_id = aws_route53_resolver_firewall_rule_group.this.id
  vpc_id                 = aws_vpc.this.id
  priority               = 101

  tags = local.tags

  depends_on = [aws_route53_resolver_firewall_rule.block]
}

# Fails closed: a lookup the firewall cannot judge is refused.
resource "aws_route53_resolver_firewall_config" "this" {
  resource_id        = aws_vpc.this.id
  firewall_fail_open = "DISABLED"
}

resource "aws_cloudwatch_log_group" "dns" {
  name              = "/vpc/${var.name}-dns-queries-${var.environment}"
  retention_in_days = var.log_retention_days

  tags = local.tags
}

resource "aws_route53_resolver_query_log_config" "this" {
  name            = local.name
  destination_arn = aws_cloudwatch_log_group.dns.arn

  tags = local.tags
}

resource "aws_route53_resolver_query_log_config_association" "this" {
  resolver_query_log_config_id = aws_route53_resolver_query_log_config.this.id
  resource_id                  = aws_vpc.this.id
}

# ---- Flow logs ----

module "flow_logs" {
  source = "../vpc-flow-logs"

  name_prefix       = var.flow_log_name_prefix
  environment       = var.environment
  vpc_id            = aws_vpc.this.id
  retention_in_days = var.log_retention_days

  tags = local.tags
}
