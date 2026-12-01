terraform {
  required_providers {
    databricks = {
      source                = "databricks/databricks"
      version               = ">= 1.13.0"
      configuration_aliases = [databricks.mws]
    }
  }
}

# The configurations take no updates, so a change to one plans to delete it while the workspace
# still uses it, and a new storage configuration replaces the workspace too. Each refuses a plan
# that would delete it.
resource "databricks_mws_networks" "this" {
  provider           = databricks.mws
  account_id         = var.databricks_account_id
  network_name       = "open-jii-mws-network-${var.environment}"
  security_group_ids = [var.sg_id]
  subnet_ids         = var.private_subnets
  vpc_id             = var.vpc_id

  lifecycle {
    prevent_destroy = true
  }
}

resource "databricks_mws_storage_configurations" "this" {
  provider                   = databricks.mws
  account_id                 = var.databricks_account_id
  bucket_name                = var.bucket_name
  storage_configuration_name = "open-jii-mws-storage-configuration-${var.environment}"

  lifecycle {
    prevent_destroy = true
  }
}

resource "databricks_mws_credentials" "this" {
  provider         = databricks.mws
  role_arn         = var.crossaccount_role_arn
  credentials_name = "open-jii-mws-creds-${var.environment}"

  lifecycle {
    prevent_destroy = true
  }
}

# No token block: it would keep a workspace access token in this root's state.
resource "databricks_mws_workspaces" "this" {
  provider       = databricks.mws
  account_id     = var.databricks_account_id
  aws_region     = var.aws_region
  workspace_name = "open-jii-databricks-workspace-${var.environment}"

  credentials_id           = databricks_mws_credentials.this.credentials_id
  storage_configuration_id = databricks_mws_storage_configurations.this.storage_configuration_id
  network_id               = databricks_mws_networks.this.network_id

  lifecycle {
    prevent_destroy = true
  }
}

# Removing an assignment revokes that principal's access, the backend's included, so it is refused
# like a deletion of the workspace.
resource "databricks_mws_permission_assignment" "workspace_access" {
  provider     = databricks.mws
  for_each     = var.principal_ids
  workspace_id = databricks_mws_workspaces.this.workspace_id
  principal_id = each.value
  permissions  = ["USER"]

  lifecycle {
    prevent_destroy = true
  }
}
