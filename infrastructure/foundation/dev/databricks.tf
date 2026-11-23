data "aws_caller_identity" "current" {}

# The environment root owns the VPC, the root bucket and the role Databricks assumes. The foundation
# role cannot read them, so their identifiers are copied here, and a change to the VPC in the
# environment root needs the same change here.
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

# The bundle deploys as the CI principal with the node principal as run-as, which needs the
# Service Principal User role. The rule set is authoritative and names only that principal:
# account admins, both OpenTofu principals among them, hold the Manager role on every service
# principal.
resource "databricks_access_control_rule_set" "node_service_principal" {
  provider = databricks.mws
  name     = "accounts/${var.databricks_account_id}/servicePrincipals/${module.node_service_principal.service_principal_application_id}/ruleSets/default"

  grant_rules {
    principals = ["servicePrincipals/${module.github_cicd_service_principal.service_principal_application_id}"]
    role       = "roles/servicePrincipal.user"
  }
}
