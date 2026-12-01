# The environment root created these. Once this root's apply has imported them, the environment
# root forgets them with removed blocks, and these blocks can go.
import {
  to = module.databricks_workspace.databricks_mws_networks.this
  id = "${nonsensitive(var.databricks_account_id)}/48c50d02-2a18-46bd-9c46-82884cb33b97"
}

import {
  to = module.databricks_workspace.databricks_mws_storage_configurations.this
  id = "${nonsensitive(var.databricks_account_id)}/e1b19385-b036-44a1-9a14-3554be711ddd"
}

import {
  to = module.databricks_workspace.databricks_mws_credentials.this
  id = "${nonsensitive(var.databricks_account_id)}/4e1355e8-a689-4b50-a70f-3bb64dee6ada"
}

import {
  to = module.databricks_workspace.databricks_mws_workspaces.this
  id = "${nonsensitive(var.databricks_account_id)}/1147213749942235"
}

import {
  to = module.databricks_workspace.databricks_mws_permission_assignment.workspace_access["node"]
  id = "1147213749942235|70581319627567"
}

import {
  to = module.databricks_workspace.databricks_mws_permission_assignment.workspace_access["github_cicd"]
  id = "1147213749942235|76308977989610"
}

import {
  to = module.node_service_principal.databricks_service_principal.this
  id = "70581319627567"
}

import {
  to = module.github_cicd_service_principal.databricks_service_principal.this
  id = "76308977989610"
}
