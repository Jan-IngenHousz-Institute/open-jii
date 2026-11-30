data "aws_caller_identity" "current" {}

# The environment root owns the VPC, the root bucket and the role Databricks assumes. The foundation
# role cannot read them, so their identifiers are given here: the subnets in the order the network
# configuration holds them, because a change to it replaces the configuration.
locals {
  databricks_vpc_id          = "vpc-013de456abef0a108"
  databricks_private_subnets = ["subnet-05c1c93d51c745e1c", "subnet-0caf03a465eb325fd"]
  databricks_sg_id           = "sg-0a79980fd603d2aa7"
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
