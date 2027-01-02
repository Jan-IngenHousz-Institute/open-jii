resource "aws_kinesis_stream" "this" {
  name             = var.stream_name
  shard_count      = var.shard_count
  retention_period = var.retention_period_hours

  # Encrypt data at rest with the AWS-managed Kinesis key (no key infra to run).
  encryption_type = "KMS"
  kms_key_id      = "alias/aws/kinesis"
}

data "aws_caller_identity" "current" {}
data "aws_region" "current" {}

locals {
  role_arn = "arn:aws:iam::${data.aws_caller_identity.current.account_id}:role/${var.role_name}"
}

# Create IAM role for Unity Catalog to assume
resource "aws_iam_role" "unity_catalog_kinesis_role" {
  name = var.role_name

  # Updated trust policy to allow self-assumption
  assume_role_policy = jsonencode({
    Version = "2012-10-17",
    Statement = concat([
      {
        Effect = "Allow",
        Principal = {
          AWS = concat(
            [var.databricks_unity_catalog_role_arn],
            var.self_trust_by_condition ? [] : [local.role_arn] # Self-reference
          )
        },
        Action = "sts:AssumeRole",
        Condition = {
          StringEquals = {
            "sts:ExternalId" = var.workspace_kinesis_credential_id
          }
        }
      }
      ], var.self_trust_by_condition ? [
      {
        # IAM refuses a trust policy that names a role before it exists, so a new role trusts
        # itself through the account and this condition.
        Effect = "Allow",
        Principal = {
          AWS = ["arn:aws:iam::${data.aws_caller_identity.current.account_id}:root"]
        },
        Action = "sts:AssumeRole",
        Condition = {
          StringEquals = {
            "sts:ExternalId" = var.workspace_kinesis_credential_id
          }
          ArnEquals = {
            "aws:PrincipalArn" = local.role_arn
          }
        }
      }
    ] : [])
  })
}

# Create IAM policy for Kinesis access
resource "aws_iam_policy" "kinesis_access_policy" {
  name        = var.policy_name
  description = "Policy for accessing Kinesis streams from Databricks"

  policy = jsonencode({
    Version = "2012-10-17",
    Statement = [
      {
        Effect = "Allow",
        Action = [
          "kinesis:GetRecords",
          "kinesis:GetShardIterator",
          "kinesis:DescribeStream",
          "kinesis:DescribeStreamSummary",
          "kinesis:ListShards",
          "kinesis:ListStreams",
          "kinesis:ListStreamConsumers",
          "kinesis:RegisterStreamConsumer",
          "kinesis:SubscribeToShard"
        ],
        Resource = [
          aws_kinesis_stream.this.arn,
          "${aws_kinesis_stream.this.arn}/*"
        ]
      },
      {
        Effect = "Allow",
        Action = [
          "kms:Decrypt",
          "kms:GenerateDataKey"
        ],
        Resource = ["*"],
        Condition = {
          StringEquals = {
            "kms:ViaService" = "kinesis.${data.aws_region.current.region}.amazonaws.com"
          }
        }
      },
      {
        Effect = "Allow",
        Action = [
          "sts:AssumeRole"
        ],
        Resource = [
          "arn:aws:iam::${data.aws_caller_identity.current.account_id}:role/${var.role_name}"
        ]
      }
    ]
  })

  depends_on = [aws_kinesis_stream.this]
}

# Attach Kinesis policy to the role
resource "aws_iam_role_policy_attachment" "kinesis_access_attachment" {
  role       = aws_iam_role.unity_catalog_kinesis_role.name
  policy_arn = aws_iam_policy.kinesis_access_policy.arn
}
