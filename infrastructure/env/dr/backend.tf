terraform {
  # Both locks while release branches cut before the lock file still lock with the table alone.
  backend "s3" {
    bucket         = "open-jii-terraform-state-dr"
    key            = "terraform.tfstate"
    region         = "eu-west-1"
    dynamodb_table = "terraform-state-lock"
    use_lockfile   = true
    encrypt        = true
  }
}
