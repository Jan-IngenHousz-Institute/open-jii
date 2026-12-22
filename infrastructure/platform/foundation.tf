# The environment's Databricks workspace, its network, storage and credential configurations, the
# USER assignments and the two service principals belong to foundation/<env>, which imported them
# (OJD-2123). This root reads their IDs from the foundation's state.
data "terraform_remote_state" "foundation" {
  backend = "s3"

  config = {
    bucket = "open-jii-terraform-state-${var.environment}"
    key    = "foundation/terraform.tfstate"
    region = var.aws_region
  }
}

# These blocks drop the moved objects from this root's state. Without `destroy = false`, removing
# them would delete the live workspace and principals. Delete this half once both environments have applied it.
removed {
  from = module.databricks_workspace.databricks_mws_workspaces.this
  lifecycle {
    destroy = false
  }
}

removed {
  from = module.databricks_workspace.databricks_mws_networks.this
  lifecycle {
    destroy = false
  }
}

removed {
  from = module.databricks_workspace.databricks_mws_storage_configurations.this
  lifecycle {
    destroy = false
  }
}

removed {
  from = module.databricks_workspace.databricks_mws_credentials.this
  lifecycle {
    destroy = false
  }
}

removed {
  from = module.databricks_workspace.databricks_mws_permission_assignment.workspace_access
  lifecycle {
    destroy = false
  }
}

removed {
  from = module.node_service_principal
  lifecycle {
    destroy = false
  }
}

removed {
  from = module.github_cicd_service_principal
  lifecycle {
    destroy = false
  }
}
