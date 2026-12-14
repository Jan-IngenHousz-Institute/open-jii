mock_provider "aws" {
  mock_resource "aws_acm_certificate" {
    defaults = {
      arn                       = "arn:aws:acm:eu-central-1:123456789012:certificate/mock"
      domain_validation_options = [{ domain_name = "lab.dev.openjii.org", resource_record_name = "_mock.lab.dev.openjii.org", resource_record_type = "CNAME", resource_record_value = "mock" }]
    }
  }
  mock_resource "aws_iam_role" { defaults = { arn = "arn:aws:iam::123456789012:role/ecs-task-role-lab-dev" } }
  mock_resource "aws_secretsmanager_secret" { defaults = { arn = "arn:aws:secretsmanager:eu-central-1:123456789012:secret:lab" } }
  mock_resource "aws_lb" { defaults = { arn = "arn:aws:elasticloadbalancing:eu-central-1:123456789012:loadbalancer/app/lab-alb/mock" } }
  mock_resource "aws_lb_target_group" { defaults = { arn = "arn:aws:elasticloadbalancing:eu-central-1:123456789012:targetgroup/lab-tg/mock" } }
  mock_resource "aws_cloudfront_function" { defaults = { arn = "arn:aws:cloudfront::123456789012:function/mock" } }
  mock_resource "aws_kms_key" { defaults = { arn = "arn:aws:kms:eu-central-1:123456789012:key/mock" } }
}
mock_provider "aws" {
  alias = "edge"
  mock_resource "aws_acm_certificate" { defaults = { arn = "arn:aws:acm:us-east-1:123456789012:certificate/mock" } }
  mock_resource "aws_cloudwatch_log_group" { defaults = { arn = "arn:aws:logs:us-east-1:123456789012:log-group:aws-waf-logs-mock" } }
  mock_resource "aws_wafv2_web_acl" { defaults = { arn = "arn:aws:wafv2:us-east-1:123456789012:global/webacl/lab/mock" } }
}
mock_provider "random" {}

# Same placeholder account as the WAF module's provider mocks.
variables {
  analytics_edge = {
    viewer_arn     = "arn:aws:cloudfront::123456789012:function/analytics"
    request_id     = "request"
    response_id    = "response"
    recording_gate = true
    routes         = jsondecode(file("../analytics-edge/routes.json"))
  }
  environment = "dev"
  seed_gate   = "{\"mode\":\"closed\"}"
  platform = {
    account     = "123456789012"
    region      = "eu-central-1"
    domain      = "dev.openjii.org"
    zone_id     = "mock"
    vpc_id      = "vpc-mock"
    subnets     = ["subnet-a", "subnet-b"]
    alb_sg      = "sg-alb"
    db_sg       = "sg-db"
    db_host     = "localhost"
    db_name     = "openjii_dev_db"
    deploy_role = "arn:aws:iam::123456789012:role/GithubActionsDeployAccess"
  }
  runner = {
    cluster        = "db-migration-runner-cluster-dev"
    image          = "db-migration-runner-ecr"
    security_group = "sg-migration"
    execution_role = "arn:aws:iam::123456789012:role/db-migration-runner-ecs-execution-role-dev"
    task_role      = "arn:aws:iam::123456789012:role/ecs-task-role-db-migration-runner-dev"
    logs           = "/aws/ecs/db-migration-runner-dev"
    master         = "arn:aws:secretsmanager:eu-central-1:123456789012:secret:mock"
  }
}

run "dev" {
  command = plan
  assert {
    condition = { for origin in aws_cloudfront_distribution.app.origin :
      origin.origin_id => origin.domain_name if startswith(origin.origin_id, "PostHog")
    } == { PostHogAssets = "eu-assets.i.posthog.com", PostHogIngest = "eu.i.posthog.com" }
    error_message = "Use the fixed EU PostHog endpoints."
  }
  assert {
    condition = [for b in aws_cloudfront_distribution.app.ordered_cache_behavior : b.path_pattern] == ["/ingest/static/*", "/ingest/*", "/_build/*"] && alltrue([
      for b in aws_cloudfront_distribution.app.ordered_cache_behavior :
      b.target_origin_id == (b.path_pattern == "/ingest/*" ? "PostHogIngest" : "PostHogAssets") &&
      b.cache_policy_id == (b.path_pattern == "/ingest/*" ? "4135ea2d-6df8-44a3-9df3-4b5a84be39ad" : "658327ea-f89d-4fab-a63d-7e88639e58f6") &&
      b.origin_request_policy_id == (b.path_pattern == "/ingest/*" ? var.analytics_edge.request_id : null) &&
      var.analytics_edge.response_id != null &&
      b.response_headers_policy_id == var.analytics_edge.response_id &&
      one(b.function_association).event_type == "viewer-request" &&
      one(b.function_association).function_arn == var.analytics_edge.viewer_arn
      if startswith(b.path_pattern, "/ingest/")
    ])
    error_message = "Both Lab ingest paths must precede the build route and use the shared viewer and policies."
  }
  assert {
    condition     = aws_cloudwatch_log_group.waf.retention_in_days == 14
    error_message = "Keep firewall logs for 14 days."
  }
  assert {
    condition = length(aws_wafv2_web_acl_logging_configuration.app.redacted_fields) == 4 && toset([
      for field in aws_wafv2_web_acl_logging_configuration.app.redacted_fields :
      length(field.query_string) == 1 ? "query" : one(field.single_header).name
    ]) == toset(["query", "cookie", "authorization", "referer"])
    error_message = "Redact query strings and all three sensitive headers."
  }
  assert {
    condition = alltrue([for config in aws_wafv2_web_acl_logging_configuration.app.logging_filter :
      config.default_behavior == "DROP" && one(config.filter).behavior == "KEEP" &&
      one(config.filter).requirement == "MEETS_ANY" &&
      toset([for c in one(config.filter).condition : one(c.action_condition).action]) == toset(["COUNT", "BLOCK"])
    ]) && length(aws_wafv2_web_acl_logging_configuration.app.logging_filter) == 1
    error_message = "Keep only counted and blocked requests."
  }
  assert {
    condition = local.web.ALLOW_SEARCH_INDEXING == "false" && aws_cloudfront_function.canonical.code == templatefile("canonical.js.tftpl", {
      canonical_host = jsonencode("lab.dev.openjii.org"), dev = true, allow_search_indexing = false
    })
    error_message = "The dev edge must run the tested cookie filter and dev redirect."
  }
  assert {
    condition = alltrue([for k in ["LAB_ENVIRONMENT", "BETTER_AUTH_URL", "OPENJII_AUTH_URL", "OPENJII_LOGIN_URL", "OPENJII_SESSION_COOKIE", "OPENJII_ADMIN_ORG_ID"] :
    alltrue([for job in values(local.jobs) : job.environment[k] == local.web[k] && !contains(keys(job.environment), "NODE_ENV") && job.environment.LAB_ENVIRONMENT == var.environment])])
    error_message = "All Lab jobs must carry the same hosted identity as the service."
  }
  assert {
    condition     = length(local.jobs.privacy.secrets) == 0 && length(jsondecode(aws_ecs_task_definition.job["privacy"].container_definitions)[0].secrets) == 0 && local.jobs.privacy.environment.AUTH_PROVIDERS == "openjii" && local.jobs.migrate.environment.AUTH_PROVIDERS == "openjii" && local.jobs.bootstrap.environment.AUTH_PROVIDERS == local.web.AUTH_PROVIDERS && (!local.prod || contains(keys(local.jobs.bootstrap.secrets), "AUTH_GITHUB_CLIENT_SECRET"))
    error_message = "Bootstrap needs every selected credential. Privacy and migrations must validate without OAuth secrets."
  }
  assert {
    condition     = local.web.AUTH_PROVIDERS == "openjii" && local.web.OPENJII_ADMIN_ORG_ID == "2ec3531a-d938-408b-ab77-6cd47ad86e59" && local.web.OPENJII_SESSION_COOKIE == "__Secure-better-auth.dev.session_token" && local.web.BETTER_AUTH_URL == "https://lab.dev.openjii.org"
    error_message = "Dev must use the dev session and JII-testing membership."
  }
  assert {
    condition     = keys(aws_secretsmanager_secret.external) == ["access"] && local.web.TELEMETRY_SOURCE == "disabled" && local.web.SYNC_INTERVAL_MINUTES == "0" && local.web.NOTIFICATIONS_DELIVERY == "disabled" && length([for k in keys(local.web_secrets) : k if startswith(k, "DATABRICKS_")]) == 0
    error_message = "Dev cannot provision or read telemetry credentials or run background workers."
  }
  assert {
    condition     = local.web.DB_USER == "equipment_runtime" && local.offline.DB_USER == "instrument_tracking" && length(local.jobs.privacy.secrets) == 0 && !contains(keys(local.web_secrets), "DB_RUNTIME_PASSWORD") && !contains(keys(local.web_secrets), "DB_CREDENTIALS") && aws_ecs_service.app.desired_count == 0
    error_message = "Keep owner access offline and the service stopped before first migration."
  }
  assert {
    condition     = length(aws_route53_record.lab) == 2 && aws_cloudfront_cache_policy.build_files.min_ttl == 0 && !one(aws_s3_bucket_server_side_encryption_configuration.privacy_manifests.rule).bucket_key_enabled
    error_message = "The dev aliases, cache policy and per-object KMS context must be retained."
  }
}

run "no_dev_telemetry" {
  command = plan
  variables { production = { telemetry = true, imported = true, domain_active = true } }
  expect_failures = [var.production]
}

run "prod_prepare" {
  command = plan
  variables {
    environment = "prod"
    platform = {
      account     = "123456789012"
      region      = "eu-central-1"
      domain      = "openjii.org"
      zone_id     = "mock"
      vpc_id      = "vpc-mock"
      subnets     = ["subnet-a", "subnet-b"]
      alb_sg      = "sg-alb"
      db_sg       = "sg-db"
      db_host     = "localhost"
      db_name     = "openjii_prod_db"
      deploy_role = "arn:aws:iam::123456789012:role/GithubActionsDeployAccess"
    }
  }
  assert {
    condition = alltrue([for k in ["LAB_ENVIRONMENT", "BETTER_AUTH_URL", "OPENJII_AUTH_URL", "OPENJII_LOGIN_URL", "OPENJII_SESSION_COOKIE", "OPENJII_ADMIN_ORG_ID"] :
    alltrue([for job in values(local.jobs) : job.environment[k] == local.web[k] && !contains(keys(job.environment), "NODE_ENV") && job.environment.LAB_ENVIRONMENT == var.environment])])
    error_message = "All Lab jobs must carry the same hosted identity as the service."
  }
  assert {
    condition     = length(local.jobs.privacy.secrets) == 0 && length(jsondecode(aws_ecs_task_definition.job["privacy"].container_definitions)[0].secrets) == 0 && local.jobs.privacy.environment.AUTH_PROVIDERS == "openjii" && local.jobs.migrate.environment.AUTH_PROVIDERS == "openjii" && local.jobs.bootstrap.environment.AUTH_PROVIDERS == local.web.AUTH_PROVIDERS && (!local.prod || contains(keys(local.jobs.bootstrap.secrets), "AUTH_GITHUB_CLIENT_SECRET"))
    error_message = "Bootstrap needs every selected credential. Privacy and migrations must validate without OAuth secrets."
  }
  assert {
    condition     = length(aws_route53_record.lab) == 0 && length(aws_cloudfront_distribution.app.aliases) == 0 && local.web.NOTIFICATIONS_DELIVERY == "disabled" && local.web.SYNC_INTERVAL_MINUTES == "0"
    error_message = "Preparing production cannot claim the alias or run workers."
  }
  assert {
    condition     = local.web.AUTH_PROVIDERS == "github,openjii" && local.web.OPENJII_ADMIN_ORG_ID == "1beb5413-3b39-4d16-81b9-87ea686dfb45" && local.web.OPENJII_SESSION_COOKIE == "__Secure-better-auth.prod.session_token" && local.web.BETTER_AUTH_URL == "https://lab.openjii.org"
    error_message = "Production sign-in must stay on the production platform."
  }
}

run "prod_live" {
  command = plan
  assert {
    condition     = !contains(keys(local.web), "POSTHOG_KEY")
    error_message = "Going live alone cannot start recording."
  }
  variables {
    stage       = "live"
    environment = "prod"
    platform = {
      account     = "123456789012"
      region      = "eu-central-1"
      domain      = "openjii.org"
      zone_id     = "mock"
      vpc_id      = "vpc-mock"
      subnets     = ["subnet-a", "subnet-b"]
      alb_sg      = "sg-alb"
      db_sg       = "sg-db"
      db_host     = "localhost"
      db_name     = "openjii_prod_db"
      deploy_role = "arn:aws:iam::123456789012:role/GithubActionsDeployAccess"
    }
    production = {
      allow_search_indexing = true
      domain_active         = true
      imported              = true
      telemetry             = true
      notifications         = true
      sender                = "notifications@mail.openjii.org"
      mail_identity         = "arn:aws:ses:eu-central-1:123456789012:identity/mail.openjii.org"
    }
  }
  assert {
    condition     = aws_cloudwatch_log_group.waf.retention_in_days == 14
    error_message = "Keep firewall logs for 14 days."
  }
  assert {
    condition = length(aws_wafv2_web_acl_logging_configuration.app.redacted_fields) == 4 && toset([
      for field in aws_wafv2_web_acl_logging_configuration.app.redacted_fields :
      length(field.query_string) == 1 ? "query" : one(field.single_header).name
    ]) == toset(["query", "cookie", "authorization", "referer"])
    error_message = "Redact query strings and all three sensitive headers."
  }
  assert {
    condition = alltrue([for config in aws_wafv2_web_acl_logging_configuration.app.logging_filter :
      config.default_behavior == "DROP" && one(config.filter).behavior == "KEEP" &&
      one(config.filter).requirement == "MEETS_ANY" &&
      toset([for c in one(config.filter).condition : one(c.action_condition).action]) == toset(["COUNT", "BLOCK"])
    ]) && length(aws_wafv2_web_acl_logging_configuration.app.logging_filter) == 1
    error_message = "Keep only counted and blocked requests."
  }
  assert {
    condition = alltrue([for k in ["LAB_ENVIRONMENT", "BETTER_AUTH_URL", "OPENJII_AUTH_URL", "OPENJII_LOGIN_URL", "OPENJII_SESSION_COOKIE", "OPENJII_ADMIN_ORG_ID"] :
    alltrue([for job in values(local.jobs) : job.environment[k] == local.web[k] && !contains(keys(job.environment), "NODE_ENV") && job.environment.LAB_ENVIRONMENT == var.environment])])
    error_message = "All Lab jobs must carry the same hosted identity as the service."
  }
  assert {
    condition     = length(local.jobs.privacy.secrets) == 0 && length(jsondecode(aws_ecs_task_definition.job["privacy"].container_definitions)[0].secrets) == 0 && local.jobs.privacy.environment.AUTH_PROVIDERS == "openjii" && local.jobs.migrate.environment.AUTH_PROVIDERS == "openjii" && local.jobs.bootstrap.environment.AUTH_PROVIDERS == local.web.AUTH_PROVIDERS && (!local.prod || contains(keys(local.jobs.bootstrap.secrets), "AUTH_GITHUB_CLIENT_SECRET"))
    error_message = "Bootstrap needs every selected credential. Privacy and migrations must validate without OAuth secrets."
  }
  assert {
    condition     = length(aws_route53_record.lab) == 2 && local.web.NOTIFICATIONS_DELIVERY == "enabled" && local.web.SYNC_INTERVAL_MINUTES == "180" && contains(keys(local.web_secrets), "DATABRICKS_HOST") && !contains(keys(local.jobs.bootstrap.secrets), "DATABRICKS_HOST")
    error_message = "Only the live production service may receive worker credentials."
  }
  assert {
    condition = local.web.ALLOW_SEARCH_INDEXING == "true" && aws_cloudfront_function.canonical.code == templatefile("canonical.js.tftpl", {
      canonical_host = jsonencode("lab.openjii.org"), dev = false, allow_search_indexing = true
      }) && alltrue([for behavior in concat(
        tolist(aws_cloudfront_distribution.app.default_cache_behavior),
        [for b in aws_cloudfront_distribution.app.ordered_cache_behavior : b if b.path_pattern == "/_build/*"]
        ) : anytrue([for fn in behavior.function_association :
          fn.event_type == "viewer-request" && fn.function_arn == aws_cloudfront_function.canonical.arn
    ])])
    error_message = "Run the tested production handler before both app and asset origin requests."
  }
}
run "refuse_premature_cutover" {
  command = plan
  variables {
    environment = "prod"
    production  = { domain_active = true }
  }
  expect_failures = [var.production]
}


run "github_only_backout" {
  command = plan
  variables {
    environment = "prod"
    production  = { github_only = true }
    platform = {
      account     = "123456789012"
      region      = "eu-central-1"
      domain      = "openjii.org"
      zone_id     = "mock"
      vpc_id      = "vpc-mock"
      subnets     = ["subnet-a", "subnet-b"]
      alb_sg      = "sg-alb"
      db_sg       = "sg-db"
      db_host     = "localhost"
      db_name     = "openjii_prod_db"
      deploy_role = "arn:aws:iam::123456789012:role/GithubActionsDeployAccess"
    }
  }
  assert {
    condition     = local.web.AUTH_PROVIDERS == "github" && local.jobs.bootstrap.environment.AUTH_PROVIDERS == "github" && local.web.OPENJII_AUTH_URL == "https://api.openjii.org/api/v1/auth" && local.web.OPENJII_LOGIN_URL == "https://openjii.org/login" && local.web.OPENJII_ADMIN_ORG_ID == "1beb5413-3b39-4d16-81b9-87ea686dfb45" && local.web.OPENJII_SESSION_COOKIE == "__Secure-better-auth.prod.session_token" && length(local.jobs.privacy.secrets) == 0
    error_message = "GitHub-only backout must preserve the production org, URLs and cookie without injecting privacy credentials."
  }
}

run "refuse_missing_edge" {
  command = plan
  variables {
    analytics_edge = {
      viewer_arn     = ""
      request_id     = ""
      response_id    = ""
      recording_gate = false
      routes         = []
    }
  }
  expect_failures = [var.analytics_edge]
}

run "before_rollout" {
  command = plan
  variables {
    analytics_edge = {
      viewer_arn     = "arn:aws:cloudfront::123456789012:function/analytics"
      request_id     = "request"
      response_id    = null
      recording_gate = false
      routes         = jsondecode(file("../analytics-edge/routes.json"))
    }
  }
  assert {
    condition = [for b in aws_cloudfront_distribution.app.ordered_cache_behavior : b.path_pattern if startswith(b.path_pattern, "/ingest/")] == ["/ingest/static/*", "/ingest/*"] && alltrue([
      for b in aws_cloudfront_distribution.app.ordered_cache_behavior :
      b.cache_policy_id == (b.path_pattern == "/ingest/*" ? "4135ea2d-6df8-44a3-9df3-4b5a84be39ad" : "658327ea-f89d-4fab-a63d-7e88639e58f6") &&
      b.origin_request_policy_id == (b.path_pattern == "/ingest/*" ? var.analytics_edge.request_id : null) &&
      b.response_headers_policy_id == null && one(b.function_association).function_arn == var.analytics_edge.viewer_arn
      if startswith(b.path_pattern, "/ingest/")
    ])
    error_message = "Retain the original web ingest settings until both environments have the new client."
  }
}

run "dev_ignores_even_a_supplied_key" {
  command = plan
  variables {
    stage      = "live"
    production = { imported = true, domain_active = true, analytics_key = "phc_fixture" }
  }
  assert {
    condition     = !contains(keys(local.web), "POSTHOG_KEY")
    error_message = "A supplied key must never reach development."
  }
}

run "approved_live_key" {
  command = plan
  variables {
    stage       = "live"
    environment = "prod"
    production  = { imported = true, domain_active = true, analytics_key = "phc_fixture" }
  }
  assert {
    condition     = local.web.POSTHOG_KEY == "phc_fixture" && alltrue([for job in values(local.jobs) : !contains(keys(job.environment), "POSTHOG_KEY")])
    error_message = "Only the live production web task receives the public project key."
  }
}

run "independent_ingest_rate" {
  command = plan
  assert {
    condition = { for r in aws_wafv2_web_acl.app.rule : r.name => r.statement[0].rate_based_statement[0].limit
      if length(r.statement[0].rate_based_statement) == 1
      && try(r.action[0].block[0].custom_response[0].response_code == 429, false)
      && try(r.statement[0].rate_based_statement[0].aggregate_key_type == "IP", false)
      && try(r.statement[0].rate_based_statement[0].evaluation_window_sec == 300, false)
    } == { auth-rate = 300, public-rate = 2000, ingest-rate = 12000 }
    error_message = "Keep separate per-IP limits with 429 responses for sign-in, application and analytics traffic."
  }
  assert {
    condition = try(alltrue([
      for scope in [
        one([for r in aws_wafv2_web_acl.app.rule : r if r.name == "public-rate"]).statement[0].rate_based_statement[0].scope_down_statement[0].not_statement[0].statement[0].and_statement[0],
        one([for r in aws_wafv2_web_acl.app.rule : r if r.name == "ingest-rate"]).statement[0].rate_based_statement[0].scope_down_statement[0].and_statement[0]
        ] : length(scope.statement) == 2 && toset([
          for part in scope.statement : one(part.byte_match_statement[0].text_transformation).type
          if part.byte_match_statement[0].search_string == "/ingest/" &&
          part.byte_match_statement[0].positional_constraint == "STARTS_WITH" &&
          length(part.byte_match_statement[0].field_to_match[0].uri_path) == 1
      ]) == toset(["NONE", "NORMALIZE_PATH"])
    ]), false)
    error_message = "The two rate rules must use the same raw and normalized prefix checks, negated only for public traffic."
  }
  assert {
    condition = try(alltrue([
      for sample in [
        { NONE = "/ingest/x", NORMALIZE_PATH = "/ingest/x", rule = "ingest-rate" },
        { NONE = "/ingest/static/x", NORMALIZE_PATH = "/ingest/static/x", rule = "ingest-rate" },
        { NONE = "//ingest/x", NORMALIZE_PATH = "/ingest/x", rule = "public-rate" },
        { NONE = "/./ingest/x", NORMALIZE_PATH = "/ingest/x", rule = "public-rate" },
        { NONE = "/INGEST/x", NORMALIZE_PATH = "/INGEST/x", rule = "public-rate" },
        { NONE = "/%69ngest/x", NORMALIZE_PATH = "/%69ngest/x", rule = "public-rate" },
        { NONE = "/ingest/../api/live", NORMALIZE_PATH = "/api/live", rule = "public-rate" }
        ] : (alltrue([
          for part in one([for r in aws_wafv2_web_acl.app.rule : r if r.name == "ingest-rate"]).statement[0].rate_based_statement[0].scope_down_statement[0].and_statement[0].statement :
          startswith(sample[one(part.byte_match_statement[0].text_transformation).type], part.byte_match_statement[0].search_string)
      ]) ? "ingest-rate" : "public-rate") == sample.rule
    ]), false)
    error_message = "Only requests inside the ingest prefix in both WAF path forms qualify for the higher rate."
  }
  assert {
    condition = try(alltrue([
      for match in [one([for r in aws_wafv2_web_acl.app.rule : r if r.name == "auth-rate"]).statement[0].rate_based_statement[0].scope_down_statement[0].byte_match_statement[0]] :
      match.search_string == "/api/auth/" && match.positional_constraint == "STARTS_WITH" &&
      length(match.field_to_match[0].uri_path) == 1 && one(match.text_transformation).type == "URL_DECODE"
    ]), false)
    error_message = "The sign-in rule still covers the decoded auth path."
  }
  assert {
    condition = length([
      for r in aws_wafv2_web_acl.app.rule : r if try(
        toset([
          for part in r.statement[0].managed_rule_group_statement[0].scope_down_statement[0].not_statement[0].statement[0].and_statement[0].statement :
          one(part.byte_match_statement[0].text_transformation).type
          if part.byte_match_statement[0].search_string == "/ingest/" &&
          part.byte_match_statement[0].positional_constraint == "STARTS_WITH" &&
          length(part.byte_match_statement[0].field_to_match[0].uri_path) == 1
      ]) == toset(["NONE", "NORMALIZE_PATH"]), false)
    ]) == 2
    error_message = "Keep analytics payloads out of both managed rule groups."
  }
}
