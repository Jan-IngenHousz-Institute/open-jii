data "aws_availability_zones" "available" {}

data "aws_ec2_managed_prefix_list" "cloudfront_global" {
  name = "com.amazonaws.global.cloudfront.origin-facing"
}

locals {
  # Use specified nat_gateway_count or default to az_count
  nat_gateway_count = var.nat_gateway_count != null ? var.nat_gateway_count : var.az_count
}

# ----
# VPC
# ----
resource "aws_vpc" "this" {
  cidr_block           = var.cidr_block
  enable_dns_support   = true
  enable_dns_hostnames = true
  tags                 = { Name = "open-jii-vpc-${var.environment}" }
}

# -----------------
# Internet Gateway
# -----------------
resource "aws_internet_gateway" "this" {
  vpc_id = aws_vpc.this.id
  tags   = { Name = "open-jii-igw-${var.environment}" }
}

# -----------------------
# Default Security Group
# -----------------------
# Default-open egress is accepted for the VPC default SG; egress is not the
# control boundary here (traffic is constrained by the app/service SGs).
#trivy:ignore:AVD-AWS-0104
resource "aws_security_group" "default" {
  name        = "open-jii-default-sg-${var.environment}"
  description = "Default security group for OpenJII VPC"
  vpc_id      = aws_vpc.this.id

  ingress {
    from_port = 0
    to_port   = 0
    protocol  = "-1"
    self      = true
  }
  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }
  tags = { Name = "open-jii-default-sg-${var.environment}" }
}

# -------------------------
# Aurora DB Security Group
# -------------------------
resource "aws_security_group" "aurora_sg" {
  count = var.create_aurora_resources ? 1 : 0

  name        = "open-jii-aurora-sg-${var.environment}"
  description = "Security group for Aurora DB"
  vpc_id      = aws_vpc.this.id


  tags = {
    "Name" = "open-jii-aurora-sg-${var.environment}"
  }
}

# -----------------------
# ALB Security Group
# -----------------------
resource "aws_security_group" "alb_sg" {
  count = var.create_alb_resources ? 1 : 0

  name        = "${var.environment}-alb-sg"
  description = "Security group for Application Load Balancer (CloudFront HTTPS access only)"
  vpc_id      = aws_vpc.this.id

  # Allow HTTPS (443) from CloudFront IP ranges only
  ingress {
    description     = "Allow HTTPS from CloudFront IP ranges only"
    from_port       = 443
    to_port         = 443
    protocol        = "tcp"
    prefix_list_ids = [data.aws_ec2_managed_prefix_list.cloudfront_global.id]
  }

  # ALB needs outbound access to forward requests to ECS tasks
  egress {
    description      = "Allow all outbound traffic"
    from_port        = 0
    to_port          = 0
    protocol         = "-1" # All protocols
    cidr_blocks      = ["0.0.0.0/0"]
    ipv6_cidr_blocks = ["::/0"]
  }

  tags = merge(var.tags, {
    Name = "${var.environment}-alb-sg"
  })
}

# -----------------------
# ECS Security Group
# -----------------------
resource "aws_security_group" "ecs_sg" {
  count = var.create_ecs_resources ? 1 : 0

  name        = "${var.environment}-ecs-sg"
  description = "Security group for ECS tasks"
  vpc_id      = aws_vpc.this.id

  # Only allow traffic from ALB on the application port
  ingress {
    description     = "Allow traffic from ALB on container port"
    from_port       = var.container_port
    to_port         = var.container_port
    protocol        = "tcp"
    security_groups = var.create_alb_resources ? [aws_security_group.alb_sg[0].id] : []
  }

  # ECS tasks need outbound access for:
  # - Pulling images from ECR
  # - Sending logs to CloudWatch
  # - API calls to AWS services
  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }

  tags = merge(var.tags, {
    Name = "${var.environment}-ecs-sg"
  })
}

# --------------------------
# Migration Task Security Group
# --------------------------
resource "aws_security_group" "migration_task_sg" {
  count = var.create_migration_resources ? 1 : 0

  name        = "${var.environment}-migration-task-sg"
  description = "Security group for database migration ECS tasks"
  vpc_id      = aws_vpc.this.id

  # Allow all outbound traffic
  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }

  tags = {
    "Name"        = "${var.environment}-migration-task-sg"
    "Environment" = var.environment
  }
}

# Allow migration tasks to access Aurora database
resource "aws_security_group_rule" "aurora_migration_ingress" {
  count = var.create_aurora_resources && var.create_migration_resources ? 1 : 0

  type                     = "ingress"
  from_port                = 5432
  to_port                  = 5432
  protocol                 = "tcp"
  source_security_group_id = aws_security_group.migration_task_sg[0].id
  security_group_id        = aws_security_group.aurora_sg[0].id
  description              = "Allow access from migration ECS tasks"
}
# ----------------------
# Security group rule to allow ECS tasks to access Aurora database
# ----------------------
resource "aws_security_group_rule" "ecs_to_aurora" {
  count = var.create_aurora_resources && var.create_ecs_resources ? 1 : 0

  type                     = "ingress"
  from_port                = 5432
  to_port                  = 5432
  protocol                 = "tcp"
  source_security_group_id = aws_security_group.ecs_sg[0].id
  security_group_id        = aws_security_group.aurora_sg[0].id
  description              = "Allow access from backend ECS tasks to Aurora database"
}

# -------------------------
# Metrics Publisher Lambda Security Group
# -------------------------
resource "aws_security_group" "metrics_publisher_lambda_sg" {
  count = var.create_metrics_publisher_resources && var.create_aurora_resources ? 1 : 0

  name        = "${var.environment}-metrics-publisher-lambda-sg"
  description = "Security group for metrics-publisher Lambda - allows outbound to Aurora on 5432"
  vpc_id      = aws_vpc.this.id

  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
    description = "Allow all outbound traffic"
  }

  tags = merge(var.tags, {
    Name = "${var.environment}-metrics-publisher-lambda-sg"
  })
}

# Allow metrics-publisher Lambda to connect to Aurora on 5432
resource "aws_security_group_rule" "metrics_publisher_to_aurora" {
  count = var.create_metrics_publisher_resources && var.create_aurora_resources ? 1 : 0

  type                     = "ingress"
  from_port                = 5432
  to_port                  = 5432
  protocol                 = "tcp"
  source_security_group_id = aws_security_group.metrics_publisher_lambda_sg[0].id
  security_group_id        = aws_security_group.aurora_sg[0].id
  description              = "Allow metrics-publisher Lambda to query Aurora on port 5432"
}

# -------------------------
# Serving Store Security Group
# -------------------------
# Pipeline code on Databricks may only open web ports, so the store serves HTTP on one.
resource "aws_security_group" "serving_store_sg" {
  count = var.create_serving_store_resources ? 1 : 0

  name        = "open-jii-serving-store-sg-${var.environment}"
  description = "Serving store: HTTP from the backend, Databricks compute and migration tasks"
  vpc_id      = aws_vpc.this.id

  tags = {
    "Name"        = "open-jii-serving-store-sg-${var.environment}"
    "Environment" = var.environment
  }
}

# Package installs, the SSM agent and the CloudWatch agent all reach out from the instance.
resource "aws_security_group_rule" "serving_store_egress" {
  count = var.create_serving_store_resources ? 1 : 0

  type              = "egress"
  from_port         = 0
  to_port           = 0
  protocol          = "-1"
  cidr_blocks       = ["0.0.0.0/0"]
  security_group_id = aws_security_group.serving_store_sg[0].id
  description       = "Allow the store to reach package repositories and AWS services"
}

resource "aws_security_group_rule" "serving_store_from_ecs" {
  count = var.create_serving_store_resources && var.create_ecs_resources ? 1 : 0

  type                     = "ingress"
  from_port                = var.serving_store_port
  to_port                  = var.serving_store_port
  protocol                 = "tcp"
  source_security_group_id = aws_security_group.ecs_sg[0].id
  security_group_id        = aws_security_group.serving_store_sg[0].id
  description              = "Allow backend ECS tasks to query the store"
}

# Databricks classic compute runs in the default security group. Serverless compute runs outside the
# VPC and cannot reach the store.
resource "aws_security_group_rule" "serving_store_from_databricks" {
  count = var.create_serving_store_resources ? 1 : 0

  type                     = "ingress"
  from_port                = var.serving_store_port
  to_port                  = var.serving_store_port
  protocol                 = "tcp"
  source_security_group_id = aws_security_group.default.id
  security_group_id        = aws_security_group.serving_store_sg[0].id
  description              = "Allow Databricks pipelines and jobs to write to the store"
}

resource "aws_security_group_rule" "serving_store_from_migration" {
  count = var.create_serving_store_resources && var.create_migration_resources ? 1 : 0

  type                     = "ingress"
  from_port                = var.serving_store_port
  to_port                  = var.serving_store_port
  protocol                 = "tcp"
  source_security_group_id = aws_security_group.migration_task_sg[0].id
  security_group_id        = aws_security_group.serving_store_sg[0].id
  description              = "Allow migration tasks to apply the store schema"
}


# -------------------------
# Macro Sandbox Lambda Security Group
# -------------------------
# Nothing uses this group or the calibration sandbox's below since both sandboxes moved to the
# sandbox-network module. They stay for one release, because Lambda can hold the old network
# interfaces for 20 minutes after the move and AWS refuses to delete a group in use.
# No inbound (Lambda doesn't receive connections).
# Outbound: HTTPS to VPC CIDR only (for ECR API, ECR DKR, and CloudWatch Logs VPC endpoints).
resource "aws_security_group" "macro_sandbox_lambda" {
  count = var.create_macro_sandbox_resources ? 1 : 0

  name        = "${var.environment}-macro-sandbox-lambda-sg"
  description = "Lambda macro execution - no inbound, HTTPS to VPC endpoints only"
  vpc_id      = aws_vpc.this.id

  tags = merge(var.tags, {
    Name     = "${var.environment}-macro-sandbox-lambda-sg"
    Security = "isolated"
  })
}

# Egress: HTTPS to VPC CIDR (ECR API, ECR DKR, CloudWatch Logs VPC endpoints)
# The destination is the endpoint security group, not the VPC CIDR: a function running
# hostile code must reach the three interface endpoints and nothing else in the VPC.
resource "aws_security_group_rule" "macro_sandbox_lambda_egress" {
  count = var.create_macro_sandbox_resources ? 1 : 0

  type                     = "egress"
  from_port                = 443
  to_port                  = 443
  protocol                 = "tcp"
  source_security_group_id = aws_security_group.macro_sandbox_vpc_endpoints[0].id
  security_group_id        = aws_security_group.macro_sandbox_lambda[0].id
  description              = "HTTPS to the interface endpoints only (ECR API, ECR DKR, CloudWatch Logs)"
}

# -------------------------
# Macro Sandbox VPC Endpoint Security Group
# -------------------------
# Dedicated SG for VPC endpoints used by macro-sandbox Lambda (ECR API, ECR DKR, Logs).
# Kept separate from the default SG to prevent macro-sandbox from reaching Databricks ENIs.
resource "aws_security_group" "macro_sandbox_vpc_endpoints" {
  count = var.create_macro_sandbox_resources ? 1 : 0

  name        = "${var.environment}-macro-sandbox-vpc-endpoints-sg"
  description = "SG for VPC endpoints in isolated subnets - only accepts traffic from macro-sandbox Lambda"
  vpc_id      = aws_vpc.this.id

  tags = merge(var.tags, {
    Name     = "${var.environment}-macro-sandbox-vpc-endpoints-sg"
    Security = "isolated"
  })
}

# Allow macro-sandbox Lambda to reach the dedicated VPC endpoint SG
resource "aws_security_group_rule" "vpc_endpoint_ingress_from_macro_sandbox" {
  count = var.create_macro_sandbox_resources ? 1 : 0

  type                     = "ingress"
  from_port                = 443
  to_port                  = 443
  protocol                 = "tcp"
  source_security_group_id = aws_security_group.macro_sandbox_lambda[0].id
  security_group_id        = aws_security_group.macro_sandbox_vpc_endpoints[0].id
  description              = "Allow Lambda macro-sandbox to reach VPC endpoints"
}

# Allow ECS tasks to reach the VPC endpoints (private_dns_enabled is VPC-wide)
resource "aws_security_group_rule" "vpc_endpoint_ingress_from_ecs" {
  count = (var.create_macro_sandbox_resources && var.create_ecs_resources) ? 1 : 0

  type                     = "ingress"
  from_port                = 443
  to_port                  = 443
  protocol                 = "tcp"
  source_security_group_id = aws_security_group.ecs_sg[0].id
  security_group_id        = aws_security_group.macro_sandbox_vpc_endpoints[0].id
  description              = "Allow ECS tasks to reach ECR and Logs VPC endpoints"
}

# Allow the serving store's CloudWatch agent to reach the Logs endpoint (private_dns_enabled is VPC-wide)
resource "aws_security_group_rule" "vpc_endpoint_ingress_from_serving_store" {
  count = (var.create_macro_sandbox_resources && var.create_serving_store_resources) ? 1 : 0

  type                     = "ingress"
  from_port                = 443
  to_port                  = 443
  protocol                 = "tcp"
  source_security_group_id = aws_security_group.serving_store_sg[0].id
  security_group_id        = aws_security_group.macro_sandbox_vpc_endpoints[0].id
  description              = "Allow the serving store to reach the Logs VPC endpoint"
}

# Allow migration tasks to reach the VPC endpoints (private_dns_enabled is VPC-wide)
resource "aws_security_group_rule" "vpc_endpoint_ingress_from_migration" {
  count = (var.create_macro_sandbox_resources && var.create_migration_resources) ? 1 : 0

  type                     = "ingress"
  from_port                = 443
  to_port                  = 443
  protocol                 = "tcp"
  source_security_group_id = aws_security_group.migration_task_sg[0].id
  security_group_id        = aws_security_group.macro_sandbox_vpc_endpoints[0].id
  description              = "Allow migration tasks to reach ECR and Logs VPC endpoints"
}

# -------------------------
# Calibration Sandbox Lambda Security Group
# -------------------------
# Its own SG rather than sharing the macro-sandbox one, so the two sandboxes stay
# independently revocable. The VPC endpoints they reach (ECR API, ECR DKR, Logs) are shared.
resource "aws_security_group" "calibration_sandbox_lambda" {
  count = var.create_calibration_sandbox_resources ? 1 : 0

  name        = "${var.environment}-calibration-sandbox-lambda-sg"
  description = "Lambda calibration execution - no inbound, HTTPS to VPC endpoints only"
  vpc_id      = aws_vpc.this.id

  tags = merge(var.tags, {
    Name     = "${var.environment}-calibration-sandbox-lambda-sg"
    Security = "isolated"
  })

  # The endpoints in the isolated subnets are guarded by the macro sandbox's SG, so
  # without it a calibration Lambda has no route to ECR and every cold start fails.
  # The ingress rule below would resolve to nothing, so refuse at plan time instead.
  lifecycle {
    precondition {
      condition     = var.create_macro_sandbox_resources
      error_message = "create_calibration_sandbox_resources requires create_macro_sandbox_resources: the isolated subnets' VPC endpoints are reached through the macro sandbox's endpoint security group."
    }
  }
}

# The destination is the endpoint security group, not the VPC CIDR: a function running
# hostile code must reach the three interface endpoints and nothing else in the VPC.
resource "aws_security_group_rule" "calibration_sandbox_lambda_egress" {
  count = (var.create_macro_sandbox_resources && var.create_calibration_sandbox_resources) ? 1 : 0

  type                     = "egress"
  from_port                = 443
  to_port                  = 443
  protocol                 = "tcp"
  source_security_group_id = aws_security_group.macro_sandbox_vpc_endpoints[0].id
  security_group_id        = aws_security_group.calibration_sandbox_lambda[0].id
  description              = "HTTPS to the interface endpoints only (ECR API, ECR DKR, CloudWatch Logs)"
}

resource "aws_security_group_rule" "vpc_endpoint_ingress_from_calibration_sandbox" {
  count = (var.create_macro_sandbox_resources && var.create_calibration_sandbox_resources) ? 1 : 0

  type                     = "ingress"
  from_port                = 443
  to_port                  = 443
  protocol                 = "tcp"
  source_security_group_id = aws_security_group.calibration_sandbox_lambda[0].id
  security_group_id        = aws_security_group.macro_sandbox_vpc_endpoints[0].id
  description              = "Allow Lambda calibration-sandbox to reach VPC endpoints"
}
# ---------------
# Public Subnets
# ---------------
# Public subnets legitimately auto-assign public IPs — they host the ALB/NAT.
# Application workloads run in the private subnets.
#trivy:ignore:AVD-AWS-0164
resource "aws_subnet" "public" {
  count                   = var.az_count
  vpc_id                  = aws_vpc.this.id
  cidr_block              = cidrsubnet(var.cidr_block, var.subnet_bits, count.index)
  availability_zone       = element(data.aws_availability_zones.available.names, count.index)
  map_public_ip_on_launch = true
  tags                    = { Name = "open-jii-public-subnet-${count.index}-${var.environment}" }
}

# ----------------
# Private Subnets 
# ----------------
resource "aws_subnet" "private" {
  count             = var.az_count
  vpc_id            = aws_vpc.this.id
  cidr_block        = cidrsubnet(var.cidr_block, var.subnet_bits, count.index + 100)
  availability_zone = element(data.aws_availability_zones.available.names, count.index)
  tags              = { Name = "open-jii-private-subnet-${count.index}-${var.environment}" }
}

# ----------------------
# Aurora DB Subnet Group
# ----------------------
resource "aws_db_subnet_group" "aurora_subnet_group" {
  count = var.create_aurora_resources ? 1 : 0

  name       = "${var.environment}-aurora-subnet-group"
  subnet_ids = aws_subnet.private[*].id

  tags = {
    "Name"        = "${var.environment} Aurora DB Subnet Group"
    "Environment" = var.environment
  }
}

# -----------------
# Isolated Subnets
# -----------------
resource "aws_subnet" "isolated" {
  count             = var.az_count
  vpc_id            = aws_vpc.this.id
  cidr_block        = cidrsubnet(var.cidr_block, var.subnet_bits, count.index + 200)
  availability_zone = element(data.aws_availability_zones.available.names, count.index)
  tags              = { Name = "open-jii-isolated-subnet-${count.index}-${var.environment}" }
}

# -------------------
# Public Route Table 
# -------------------
resource "aws_route_table" "public" {
  vpc_id = aws_vpc.this.id
  tags   = { Name = "open-jii-public-rt-${var.environment}" }
}

resource "aws_route" "public_internet" {
  route_table_id         = aws_route_table.public.id
  destination_cidr_block = "0.0.0.0/0"
  gateway_id             = aws_internet_gateway.this.id
}

resource "aws_route_table_association" "public_assoc" {
  count          = var.az_count
  subnet_id      = aws_subnet.public[count.index].id
  route_table_id = aws_route_table.public.id
}

# -------------
# NAT Gateways 
# -------------
resource "aws_eip" "nat" {
  count  = local.nat_gateway_count
  domain = "vpc"
}

resource "aws_nat_gateway" "nat" {
  count         = local.nat_gateway_count
  allocation_id = aws_eip.nat[count.index].id
  subnet_id     = aws_subnet.public[count.index].id
  tags          = { Name = "open-jii-nat-${count.index}-${var.environment}" }
}

# ---------------------
# Private Route Tables
# ---------------------
resource "aws_route_table" "private" {
  count  = var.az_count
  vpc_id = aws_vpc.this.id
  tags   = { Name = "open-jii-private-rt-${count.index}-${var.environment}" }
}

resource "aws_route" "private_nat" {
  count                  = var.az_count
  route_table_id         = aws_route_table.private[count.index].id
  destination_cidr_block = "0.0.0.0/0"
  # Use modulo to distribute subnets across available NAT gateways
  nat_gateway_id = aws_nat_gateway.nat[count.index % local.nat_gateway_count].id
}

resource "aws_route_table_association" "private_assoc" {
  count          = var.az_count
  subnet_id      = aws_subnet.private[count.index].id
  route_table_id = aws_route_table.private[count.index].id
}

# ---------------------
# Isolated Route Table
# ---------------------
resource "aws_route_table" "isolated" {
  vpc_id = aws_vpc.this.id
  tags   = { Name = "open-jii-isolated-rt-${var.environment}" }
}

resource "aws_route_table_association" "isolated_assoc" {
  count          = var.az_count
  subnet_id      = aws_subnet.isolated[count.index].id
  route_table_id = aws_route_table.isolated.id
}
