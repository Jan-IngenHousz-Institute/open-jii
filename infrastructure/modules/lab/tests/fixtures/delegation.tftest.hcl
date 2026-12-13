mock_provider "aws" {}
mock_provider "aws" { alias = "lab_edge" }
mock_provider "random" {}

run "prod_keeps_delegation" {
  command = plan
  assert {
    condition     = length(module.lab_subdomain_delegation) == 1 && jsondecode(file("lab.auto.tfvars.json")).aurora_max_capacity == 1
    error_message = "Preserve the delegation and committed production cap pending approval."
  }
}
