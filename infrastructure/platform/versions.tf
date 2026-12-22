terraform {
  required_version = ">= 1.11.0"

  required_providers {
    databricks = {
      source  = "databricks/databricks"
      version = "~> 1.142"
    }

    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.72"
    }
    grafana = {
      source  = "grafana/grafana"
      version = "~> 4.54"
    }

    posthog = {
      source  = "posthog/posthog"
      version = "~> 1.0"
    }

    random = {
      source  = "hashicorp/random"
      version = "~> 3.9"
    }

    time = {
      source  = "hashicorp/time"
      version = "~> 0.14"
    }
  }
}

provider "aws" {
  region = var.aws_region
}

# The DR region, for the backups and replicas that cross into it.
provider "aws" {
  alias  = "dr"
  region = var.dr_region
}

provider "databricks" {
  alias         = "mws"
  host          = "https://accounts.cloud.databricks.com"
  account_id    = var.databricks_account_id
  client_id     = local.databricks_client_id
  client_secret = var.databricks_client_secret
  auth_type     = var.databricks_auth_type
}

provider "databricks" {
  alias         = "workspace"
  host          = var.databricks_host
  client_id     = local.databricks_client_id
  client_secret = var.databricks_client_secret
  auth_type     = var.databricks_auth_type
  # The federation policies accept the account ID, not the workspace's token endpoint.
  audience = var.databricks_account_id
}

provider "grafana" {
  alias = "amg"
  url   = module.managed_grafana_workspace.amg_url
  auth  = var.grafana_auth_service_token
}

# The one openJII project, which every environment shares; posthog.tf says why only dev applies it.
# OpenTofu configures the provider even where module.posthog has no instance, and the provider
# refuses an empty key, so an environment that manages no PostHog passes a placeholder.
provider "posthog" {
  host       = "https://eu.posthog.com"
  project_id = "80726"
  api_key    = var.manage_posthog ? var.posthog_tofu_api_key : "unused-without-posthog"
}
