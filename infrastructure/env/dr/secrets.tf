# Values OpenTofu no longer holds. If a DR state has them, these blocks drop them from the state
# instead of deleting them; with no DR state they do nothing.

removed {
  from = module.ses_secrets.aws_secretsmanager_secret_version.secret_version
  lifecycle {
    destroy = false
  }
}

removed {
  from = module.ses.aws_iam_access_key.ses_smtp
  lifecycle {
    destroy = false
  }
}

removed {
  from = module.auth_secrets.aws_secretsmanager_secret_version.secret_version
  lifecycle {
    destroy = false
  }
}

removed {
  from = module.databricks_secrets.aws_secretsmanager_secret_version.secret_version
  lifecycle {
    destroy = false
  }
}

removed {
  from = module.contentful_secrets.aws_secretsmanager_secret_version.secret_version
  lifecycle {
    destroy = false
  }
}

removed {
  from = module.mailchimp_secrets.aws_secretsmanager_secret_version.secret_version
  lifecycle {
    destroy = false
  }
}
