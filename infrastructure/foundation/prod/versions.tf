terraform {
  required_version = ">= 1.11.0"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = ">= 5.0"
    }

    databricks = {
      source  = "databricks/databricks"
      version = "~> 1.142"
    }
  }
}

provider "aws" {
  region = var.aws_region
}

# Required by the s3 module; the state bucket replicates nothing.
provider "aws" {
  alias  = "dr"
  region = var.dr_region
}

# The account, which holds the workspace and the service principals. The plan signs in as the
# environment's deploy identity and the apply as the foundation's, each through a federation policy
# for its GitHub environment.
provider "databricks" {
  alias      = "mws"
  host       = "https://accounts.cloud.databricks.com"
  account_id = var.databricks_account_id
  client_id  = var.databricks_auth_type == "databricks-cli" ? null : var.databricks_client_id
  auth_type  = var.databricks_auth_type
}
