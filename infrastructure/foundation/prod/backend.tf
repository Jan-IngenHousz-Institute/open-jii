terraform {
  # Both locks while release branches cut before the lock file still lock with the table alone.
  backend "s3" {
    bucket         = "open-jii-terraform-state-prod"
    key            = "foundation/terraform.tfstate"
    region         = "eu-central-1"
    dynamodb_table = "terraform-state-lock"
    use_lockfile   = true
    encrypt        = true
  }
}
