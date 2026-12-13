mock_provider "aws" {
  mock_data "aws_caller_identity" { defaults = { account_id = "123456789012" } }
  mock_resource "aws_iam_policy" { defaults = { arn = "arn:aws:iam::123456789012:policy/mock" } }
}

variables {
  aws_region          = "eu-central-1"
  environment         = "prod"
  github_environments = ["prod"]
  role_name           = "GithubActionsDeployAccess"
  repository          = "Jan-IngenHousz-Institute/open-jii"
}

run "deploy_cannot_write_or_remove_operator_evidence" {
  command = plan
  assert {
    condition = anytrue([for s in jsondecode(aws_iam_role_policy.lab[0].policy).Statement :
      s.Effect == "Deny" &&
      toset(s.Action) == toset(["ssm:PutParameter", "ssm:DeleteParameter", "ssm:DeleteParameters"]) &&
      toset(s.Resource) == toset([for suffix in ["import", "privacy/*", "drill/*"] : "arn:aws:ssm:eu-central-1:123456789012:parameter/lab/prod/${suffix}"])
    ])
    error_message = "The platform SSM wildcard must never let a deploy approve itself or reset an execution."
  }
}
