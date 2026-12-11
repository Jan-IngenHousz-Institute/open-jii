output "volume_id" {
  description = "The ID of the created Databricks volume"
  value       = databricks_volume.this.id
}

output "volume_name" {
  description = "The name of the created volume"
  value       = databricks_volume.this.name
}

output "volume_path" {
  description = "The fully qualified volume path in /Volumes format"
  value       = "/Volumes/${databricks_volume.this.catalog_name}/${databricks_volume.this.schema_name}/${databricks_volume.this.name}"

  # Whoever is handed the path reads or writes it, so it waits for the grants as well as the volume.
  depends_on = [databricks_grant.volume]
}
