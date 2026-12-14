output "id" {
  description = "The project's id"
  value       = posthog_project_settings.project.id
}

output "app_urls" {
  value = posthog_project_settings.project.app_urls
}

output "cookieless_server_hash_mode" {
  value = posthog_project_settings.project.cookieless_server_hash_mode
}
