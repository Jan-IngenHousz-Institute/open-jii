data "aws_caller_identity" "current" {}

# The environment root owns the VPC, the root bucket and the role Databricks assumes. The foundation
# role cannot read them, so their identifiers are copied here, and a change to the VPC in the
# environment root needs the same change here.
locals {
  databricks_vpc_id          = "vpc-0188aa0d249ae3257"
  databricks_private_subnets = ["subnet-08b04831b2d625402", "subnet-08b34564a2123b52e"]
  databricks_sg_id           = "sg-09fa67efc00449f77"
}

module "databricks_workspace" {
  source = "../../modules/databricks/account-workspace"

  aws_region            = var.aws_region
  environment           = var.environment
  databricks_account_id = var.databricks_account_id

  bucket_name           = "open-jii-databricks-root-bucket-${var.environment}"
  crossaccount_role_arn = "arn:aws:iam::${data.aws_caller_identity.current.account_id}:role/open-jii-databricks-crossaccount-role-${var.environment}"
  vpc_id                = local.databricks_vpc_id
  private_subnets       = local.databricks_private_subnets
  sg_id                 = local.databricks_sg_id

  principal_ids = {
    node        = module.node_service_principal.service_principal_id
    github_cicd = module.github_cicd_service_principal.service_principal_id
  }

  providers = {
    databricks.mws = databricks.mws
  }
}

module "node_service_principal" {
  source       = "../../modules/databricks/service_principal"
  display_name = "node-service-principal-${var.environment}"

  providers = {
    databricks.mws = databricks.mws
  }
}

module "github_cicd_service_principal" {
  source       = "../../modules/databricks/service_principal"
  display_name = "github-cicd-service-principal-${var.environment}"

  providers = {
    databricks.mws = databricks.mws
  }
}
