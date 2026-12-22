# The bucket comes from the environment's backend file: tofu init -backend-config=<env>.s3.tfbackend
terraform {
  # Both locks while release branches cut before the lock file still lock with the table alone.
  backend "s3" {
    key            = "terraform.tfstate"
    region         = "eu-central-1"
    dynamodb_table = "terraform-state-lock"
    use_lockfile   = true
    encrypt        = true
  }
}
