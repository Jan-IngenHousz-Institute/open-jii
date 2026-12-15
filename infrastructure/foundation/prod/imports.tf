# The environment root created these. Once this root's apply has imported them, the environment
# root forgets them with removed blocks, and these blocks can go.
import {
  to = module.databricks_workspace.databricks_mws_networks.this
  id = "${nonsensitive(var.databricks_account_id)}/3a89ed3d-f04b-4c81-bfd7-fc6ef4fd675f"
}

import {
  to = module.databricks_workspace.databricks_mws_storage_configurations.this
  id = "${nonsensitive(var.databricks_account_id)}/0fb87ef4-d884-448e-a093-10f30d3ab78b"
}

import {
  to = module.databricks_workspace.databricks_mws_credentials.this
  id = "${nonsensitive(var.databricks_account_id)}/a1869212-27c7-4e39-aba1-d26cced8e457"
}

import {
  to = module.databricks_workspace.databricks_mws_workspaces.this
  id = "${nonsensitive(var.databricks_account_id)}/3969991335717520"
}

import {
  to = module.databricks_workspace.databricks_mws_permission_assignment.workspace_access["node"]
  id = "3969991335717520|71394172733229"
}

import {
  to = module.databricks_workspace.databricks_mws_permission_assignment.workspace_access["github_cicd"]
  id = "3969991335717520|77749787147423"
}

import {
  to = module.node_service_principal.databricks_service_principal.this
  id = "71394172733229"
}

import {
  to = module.github_cicd_service_principal.databricks_service_principal.this
  id = "77749787147423"
}
