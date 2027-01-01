# Prod's Databricks workspace, its network, storage and credential configurations, the USER
# assignments and the two service principals belong to foundation/prod, which imported them
# (OJD-2123). This root reads their IDs from the foundation's state.
data "terraform_remote_state" "foundation" {
  backend = "s3"

  config = {
    bucket = "open-jii-terraform-state-${var.environment}"
    key    = "foundation/terraform.tfstate"
    region = var.aws_region
  }
}
