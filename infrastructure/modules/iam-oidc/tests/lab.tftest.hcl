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

run "deploy_manages_the_response_policy" {
  command = plan
  assert {
    condition = toset(flatten([for policy in values(aws_iam_policy.oidc_role_policies) : [
      for s in jsondecode(policy.policy).Statement : [
        for action in s.Action : action if startswith(action, "cloudfront:") && strcontains(action, "ResponseHeaders")
      ] if s.Effect == "Allow"
      ]])) == toset([
      "cloudfront:CreateResponseHeadersPolicy",
      "cloudfront:GetResponseHeadersPolicy",
      "cloudfront:UpdateResponseHeadersPolicy",
      "cloudfront:DeleteResponseHeadersPolicy",
    ])
    error_message = "The deploy role needs only create, get, update and delete for the response policy."
  }
  assert {
    condition     = alltrue([for p in values(aws_iam_policy.oidc_role_policies) : length(p.policy) <= 6144])
    error_message = "Each deploy policy must fit the managed policy limit."
  }
}
