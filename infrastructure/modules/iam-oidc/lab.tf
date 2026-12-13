# Keep Lab management permissions out of the service and task roles.
resource "aws_iam_role_policy" "lab" {
  count = contains(["dev", "prod"], var.environment) ? 1 : 0
  name  = "lab-operations"
  role  = aws_iam_role.oidc_role.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect = "Deny"
        Action = ["ssm:PutParameter", "ssm:DeleteParameter", "ssm:DeleteParameters"]
        Resource = [
          for path in ["import", "privacy/*", "drill/*"] :
          "arn:aws:ssm:${var.aws_region}:${data.aws_caller_identity.current.account_id}:parameter/lab/${var.environment}/${path}"
        ]
      },
      {
        Effect   = "Allow"
        Action   = ["cloudwatch:PutMetricAlarm", "cloudwatch:DescribeAlarms", "cloudwatch:DeleteAlarms", "cloudwatch:ListTagsForResource", "cloudwatch:TagResource", "cloudwatch:UntagResource"]
        Resource = "arn:aws:cloudwatch:${var.aws_region}:${data.aws_caller_identity.current.account_id}:alarm:jii-instrument-tracking-${var.environment}-*"
      },
      {
        Effect   = "Allow"
        Action   = ["ecr:DescribeImageScanFindings", "ecr:DescribeImages"]
        Resource = "arn:aws:ecr:${var.aws_region}:${data.aws_caller_identity.current.account_id}:repository/jii-instrument-tracking-${var.environment}"
      },
      {
        Effect   = "Allow"
        Action   = ["logs:GetLogEvents"]
        Resource = "arn:aws:logs:${var.aws_region}:${data.aws_caller_identity.current.account_id}:log-group:/ecs/lab-${var.environment}:log-stream:privacy/privacy/*"
      }
    ]
  })
}
