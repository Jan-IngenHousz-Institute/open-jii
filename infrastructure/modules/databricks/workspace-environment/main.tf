# The part of a Databricks workspace its environment root keeps: the IAM role Databricks assumes to
# run the workspace in this account, and the workspace's Kinesis credential. The workspace itself,
# its configurations and its USER assignments are account objects, in modules/databricks/account-workspace.
terraform {
  required_providers {
    databricks = {
      source                = "databricks/databricks"
      version               = ">= 1.13.0"
      configuration_aliases = [databricks.workspace]
    }
  }
}

data "databricks_aws_assume_role_policy" "this" {
  external_id = var.databricks_account_id
}

data "databricks_aws_crossaccount_policy" "this" {}

resource "aws_iam_role" "cross_account_role" {
  name               = "open-jii-databricks-crossaccount-role-${var.environment}"
  assume_role_policy = data.databricks_aws_assume_role_policy.this.json
}

resource "aws_iam_role_policy" "this" {
  name   = "open-jii-databricks-s3-policy-${var.environment}"
  role   = aws_iam_role.cross_account_role.id
  policy = data.databricks_aws_crossaccount_policy.this.json
}

resource "databricks_credential" "kinesis" {
  count = var.kinesis_role_arn != null && var.kinesis_role_name != null ? 1 : 0

  name     = "${var.kinesis_role_name}-${var.environment}"
  provider = databricks.workspace
  aws_iam_role {
    role_arn = var.kinesis_role_arn
  }
  purpose = "SERVICE"
  comment = "Kinesis access credential managed by Terraform for ${var.environment}"
}
