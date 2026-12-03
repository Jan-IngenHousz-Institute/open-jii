# The environment root reads these from this root's state. The application IDs are client IDs,
# which the public logs must not show.
output "databricks_workspace_id" {
  description = "ID of the environment's Databricks workspace"
  value       = module.databricks_workspace.workspace_id
}

output "node_service_principal_application_id" {
  description = "Application ID of the service principal the backend signs in to Databricks as"
  value       = module.node_service_principal.service_principal_application_id
  sensitive   = true
}

output "github_cicd_service_principal_application_id" {
  description = "Application ID of the service principal CI deploys the Databricks bundles as"
  value       = module.github_cicd_service_principal.service_principal_application_id
  sensitive   = true
}
