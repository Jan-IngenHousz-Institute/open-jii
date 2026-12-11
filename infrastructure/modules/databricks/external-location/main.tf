terraform {
  required_providers {
    databricks = {
      source                = "databricks/databricks"
      version               = ">= 1.13.0"
      configuration_aliases = [databricks.workspace]
    }
  }
}

# Create external location using workspace provider
resource "databricks_external_location" "this" {
  provider = databricks.workspace

  name            = var.external_location_name
  url             = "s3://${var.bucket_name}/${var.external_location_path}"
  credential_name = var.storage_credential_name
  isolation_mode  = var.isolation_mode
  read_only       = var.read_only
  comment         = var.comment != "" ? var.comment : "Managed by Terraform - ${var.environment} external location"

  # Left unset when off, so locations created before file events existed keep their settings.
  enable_file_events = var.enable_file_events ? true : null

  dynamic "file_event_queue" {
    for_each = var.enable_file_events ? [1] : []

    content {
      managed_sqs {}
    }
  }
}

# Create grants for the external location
resource "databricks_grants" "this" {
  for_each = var.grants
  provider = databricks.workspace

  external_location = databricks_external_location.this.id

  grant {
    principal  = each.value.principal
    privileges = each.value.privileges
  }
}