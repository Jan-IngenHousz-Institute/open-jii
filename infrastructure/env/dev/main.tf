data "aws_caller_identity" "current" {}

data "aws_dynamodb_table" "terraform_state_lock" {
  name = "terraform-state-lock"
}

data "aws_iam_role" "github_actions_deploy" {
  name = "GithubActionsDeployAccess"
}

data "aws_iam_openid_connect_provider" "github" {
  arn = "arn:aws:iam::${data.aws_caller_identity.current.account_id}:oidc-provider/token.actions.githubusercontent.com"
}

module "backup" {
  source = "../../modules/backup"

  vault_name  = "open-jii-${var.environment}-backup-vault"
  environment = var.environment

  aurora_cluster_arns = [module.aurora_db.cluster_arn]

  dynamodb_table_arns = [
    data.aws_dynamodb_table.terraform_state_lock.arn,
  ]

  backup_retention_days    = 14
  dr_backup_retention_days = 30

  providers = {
    aws    = aws
    aws.dr = aws.dr
  }

  tags = {
    Environment = var.environment
    Project     = "open-jii"
    ManagedBy   = "terraform"
    Component   = "disaster-recovery"
  }

  depends_on = [module.aurora_db]
}

module "cloudwatch" {
  source                 = "../../modules/cloudwatch"
  aws_region             = var.aws_region
  log_retention_days     = 60
  cloudwatch_role_name   = "open_jii_${var.environment}_iot_logging_role"
  cloudwatch_policy_name = "open_jii_${var.environment}_iot_logging_policy"
}

# Access logs bucket
module "logs_bucket" {
  source      = "../../modules/s3"
  bucket_name = "open-jii-${var.aws_region}-access-logs"

  # Configure for logging purposes
  enable_versioning = false

  # Lets the backend ALB's enable_access_logs actually deliver to this bucket.
  elb_log_delivery_prefixes = ["backend-private-alb-logs"]

  lifecycle_rules = [{
    id                                 = "expire-cloudfront-access-logs"
    status                             = "Enabled"
    prefix                             = "cloudfront-logs/"
    transitions                        = []
    expiration_days                    = 30
    noncurrent_version_expiration_days = 30
  }]

  tags = {
    Environment = var.environment
    Project     = "open-jii"
    ManagedBy   = "Terraform"
    Component   = "logging"
  }

  providers = {
    aws    = aws
    aws.dr = aws.dr
  }
}

module "docusaurus_s3" {
  source                      = "../../modules/s3"
  enable_versioning           = false
  bucket_name                 = "open-jii-docs-public-${var.environment}"
  cloudfront_distribution_arn = module.docs_cloudfront.cloudfront_distribution_arn
  create_cloudfront_policy    = true

  providers = {
    aws    = aws
    aws.dr = aws.dr
  }
}

module "status_public_s3" {
  source                      = "../../modules/s3"
  enable_versioning           = false
  bucket_name                 = "open-jii-status-public-${var.environment}"
  cloudfront_distribution_arn = module.status_cloudfront.cloudfront_distribution_arn
  create_cloudfront_policy    = true

  providers = {
    aws    = aws
    aws.dr = aws.dr
  }
}

module "status_state_s3" {
  source            = "../../modules/s3"
  enable_versioning = true
  bucket_name       = "open-jii-status-state-${var.environment}"

  # Rewritten every minute; a week of old versions is enough to roll back a bad write.
  lifecycle_rules = [{
    id                                 = "expire-old-state"
    status                             = "Enabled"
    transitions                        = []
    noncurrent_version_expiration_days = 7
  }]

  providers = {
    aws    = aws
    aws.dr = aws.dr
  }
}

# Uploaded images. Deleting one must leave nothing behind: there is no replica, and the module only
# suspends versioning, so the first rule clears the marker that a delete leaves under the image's
# name. The second empties what a failed self-check left; a real owner's id is a UUID, so the prefix
# matches none.
module "images_s3" {
  source                      = "../../modules/s3"
  enable_versioning           = false
  bucket_name                 = "open-jii-images-${var.environment}"
  cloudfront_distribution_arn = module.images_cloudfront.cloudfront_distribution_arn
  create_cloudfront_policy    = true

  tags = {
    Environment = var.environment
    Project     = "open-jii"
    ManagedBy   = "Terraform"
    Component   = "images-s3"
  }

  lifecycle_rules = [
    {
      id                           = "expire-delete-markers"
      status                       = "Enabled"
      transitions                  = []
      expired_object_delete_marker = true
    },
    {
      id              = "expire-self-check-images"
      status          = "Enabled"
      prefix          = "avatars/self-check"
      transitions     = []
      expiration_days = 1
    }
  ]

  providers = {
    aws    = aws
    aws.dr = aws.dr
  }
}

module "kinesis" {
  source      = "../../modules/kinesis"
  stream_name = "open-jii-${var.environment}-data-ingest-stream"

  # The pipelines that read it are stopped from Friday evening to Monday morning (local.pipeline_hours).
  retention_period_hours = 168

  workspace_kinesis_credential_id = var.kinesis_credential_id
}

module "iot_raw_archive_s3" {
  source      = "../../modules/s3"
  bucket_name = "open-jii-iot-raw-archive-${var.environment}"

  enable_versioning = false

  lifecycle_rules = [
    {
      id     = "archive-tiering"
      status = "Enabled"
      transitions = [
        { days = 30, storage_class = "STANDARD_IA" },
        { days = 90, storage_class = "GLACIER" },
        { days = 365, storage_class = "DEEP_ARCHIVE" }
      ]
      expiration_days = null
    }
  ]

  tags = {
    Environment = var.environment
    Project     = "open-jii"
    ManagedBy   = "terraform"
    Component   = "iot"
  }

  providers = {
    aws    = aws
    aws.dr = aws.dr
  }
}

module "large_iot_s3" {
  source      = "../../modules/s3"
  bucket_name = "open-jii-large-iot-${var.environment}"

  enable_versioning = false

  lifecycle_rules = [
    {
      id     = "archive-tiering"
      status = "Enabled"
      transitions = [
        { days = 30, storage_class = "STANDARD_IA" },
        { days = 90, storage_class = "GLACIER" },
        { days = 365, storage_class = "DEEP_ARCHIVE" }
      ]
      expiration_days = null
    }
  ]

  tags = {
    Environment = var.environment
    Project     = "open-jii"
    ManagedBy   = "terraform"
    Component   = "iot"
  }

  providers = {
    aws    = aws
    aws.dr = aws.dr
  }
}

module "iot_firehose" {
  source = "../../modules/firehose"

  delivery_stream_name   = "open-jii-${var.environment}-iot-raw-archive"
  destination_bucket_arn = module.iot_raw_archive_s3.bucket_arn
  s3_prefix              = "raw-iot/!{timestamp:yyyy/MM/dd}/"
  error_output_prefix    = "raw-iot-errors/!{firehose:error-output-type}/!{timestamp:yyyy/MM/dd}/"

  role_name   = "open_jii_${var.environment}_firehose_raw_archive_role"
  policy_name = "open_jii_${var.environment}_firehose_raw_archive_policy"

  tags = {
    Environment = var.environment
    Project     = "open-jii"
    ManagedBy   = "terraform"
    Component   = "iot"
  }
}

module "firmware_s3" {
  source      = "../../modules/s3"
  bucket_name = "open-jii-firmware-${var.environment}"

  # Versioned: a released artifact is immutable evidence of what a device was
  # told to install, and AWS IoT presigns a specific object at delivery.
  enable_versioning = true

  tags = {
    Environment = var.environment
    Project     = "open-jii"
    ManagedBy   = "terraform"
    Component   = "iot-firmware"
  }

  providers = {
    aws    = aws
    aws.dr = aws.dr
  }
}

module "iot_core" {
  source      = "../../modules/iot-core"
  environment = var.environment

  iot_kinesis_role_name   = "open_jii_${var.environment}_iot_kinesis_role"
  iot_kinesis_policy_name = "open_jii_${var.environment}_iot_kinesis_policy"
  kinesis_stream_name     = module.kinesis.kinesis_stream_name
  kinesis_stream_arn      = module.kinesis.kinesis_stream_arn

  cloudwatch_role_arn = module.cloudwatch.iot_cloudwatch_role_arn

  s3_archive_bucket_name = module.iot_raw_archive_s3.bucket_id
  s3_archive_bucket_arn  = module.iot_raw_archive_s3.bucket_arn
  iot_s3_role_name       = "open_jii_${var.environment}_iot_s3_role"
  iot_s3_policy_name     = "open_jii_${var.environment}_iot_s3_policy"

  firehose_delivery_stream_name = module.iot_firehose.delivery_stream_name
  firehose_delivery_stream_arn  = module.iot_firehose.delivery_stream_arn
  iot_firehose_role_name        = "open_jii_${var.environment}_iot_firehose_role"
  iot_firehose_policy_name      = "open_jii_${var.environment}_iot_firehose_policy"

  large_iot_bucket_arn = module.large_iot_s3.bucket_arn

  enable_fleet_indexing            = true
  enable_databricks_lifecycle_read = true

  firmware_bucket_arn  = module.firmware_s3.bucket_arn
  enable_firmware_jobs = true

  payload_sample_percent = 10
}

module "firmware_rollout_role" {
  source = "../../modules/iam-firmware-rollout"

  aws_region          = var.aws_region
  environment         = var.environment
  oidc_provider_arn   = data.aws_iam_openid_connect_provider.github.arn
  firmware_bucket_arn = module.firmware_s3.bucket_arn
  presign_role_arn    = module.iot_core.jobs_presign_role_arn
}

module "cognito" {
  source             = "../../modules/cognito"
  region             = var.aws_region
  environment        = var.environment
  identity_pool_name = "open-jii-${var.environment}-iot-identity-pool"
}

module "vpc" {
  source      = "../../modules/vpc"
  environment = var.environment

  # A zone's outage may cut dev's outbound traffic. Prod keeps a gateway in each zone.
  nat_gateway_count = 1
}

module "vpc_endpoints" {
  source = "../../modules/vpc-endpoints"

  aws_region  = var.aws_region
  environment = var.environment

  vpc_id                  = module.vpc.vpc_id
  private_route_table_ids = module.vpc.private_rt_ids
  public_route_table_ids  = module.vpc.public_rt_ids
  private_subnet_ids      = module.vpc.private_subnets
  security_group_ids      = [module.vpc.default_sg_id]

  isolated_route_table_ids    = module.vpc.isolated_rt_ids
  isolated_subnet_ids         = module.vpc.isolated_subnets
  isolated_security_group_ids = [module.vpc.macro_sandbox_vpc_endpoints_security_group_id]
  create_ecr_api_endpoint     = true
  create_ecr_dkr_endpoint     = true
  create_logs_endpoint        = true
}

module "macro_sandbox" {
  source = "../../modules/macro-sandbox"

  aws_region          = var.aws_region
  environment         = var.environment
  ci_cd_role_arn      = data.aws_iam_role.github_actions_deploy.arn
  isolated_subnet_ids = module.vpc.isolated_subnets
  lambda_sg_id        = module.vpc.macro_sandbox_lambda_security_group_id

  languages = {
    # 1769 MB is one full vCPU, and a Python call's start-up is CPU-bound imports.
    python = { memory = 1769, timeout = 65 }
    js     = { memory = 512, timeout = 65 }
    r      = { memory = 1024, timeout = 65 }
  }

  image_tag = var.release_sha

  # Dev overrides
  image_tag_mutability = "IMMUTABLE"
  force_delete         = true
  log_retention_days   = 7

  reserved_concurrent_executions = 10

  tags = {
    Environment = var.environment
    Project     = "open-jii"
    ManagedBy   = "terraform"
  }
}

module "calibration_sandbox" {
  source = "../../modules/calibration-sandbox"

  aws_region          = var.aws_region
  environment         = var.environment
  ci_cd_role_arn      = data.aws_iam_role.github_actions_deploy.arn
  isolated_subnet_ids = module.vpc.isolated_subnets
  lambda_sg_id        = module.vpc.calibration_sandbox_lambda_security_group_id
  flow_log_group_name = module.macro_sandbox.flow_log_group_name

  # The handler stops a fitting script at 30s and returns its own error, so the
  # function needs headroom above that for the graceful failure to win.
  memory  = 1024
  timeout = 45

  image_tag = var.release_sha

  # Dev overrides
  image_tag_mutability = "IMMUTABLE"
  force_delete         = true
  log_retention_days   = 7

  reserved_concurrent_executions = 5

  tags = {
    Environment = var.environment
    Project     = "open-jii"
    ManagedBy   = "terraform"
  }
}

module "databricks_workspace_s3_policy" {
  source      = "../../modules/databricks/workspace-s3-policy"
  bucket_name = "open-jii-databricks-root-bucket-${var.environment}"
}

module "databricks_workspace_s3" {
  source             = "../../modules/s3"
  bucket_name        = "open-jii-databricks-root-bucket-${var.environment}"
  enable_versioning  = true # required by CRR
  custom_policy_json = module.databricks_workspace_s3_policy.policy_json

  enable_crr = true

  providers = {
    aws    = aws
    aws.dr = aws.dr
  }
}

# The workspace, its configurations and the service principals are in foundation/dev
# (foundation.tf). This keeps the role Databricks assumes and the workspace's Kinesis credential.
module "databricks_workspace" {
  source = "../../modules/databricks/workspace-environment"

  environment           = var.environment
  databricks_account_id = var.databricks_account_id

  kinesis_role_arn  = module.kinesis.role_arn
  kinesis_role_name = module.kinesis.role_name

  providers = {
    databricks.workspace = databricks.workspace
  }
}

# Workers keep 8 GB per core: Python UDF workers run outside Spark's heap and cannot
# spill, and the end state has not yet run on long-lived clusters. r6id is the newest x86
# r generation with the disk cache, and spot rarely reclaims it. Graviton's r7gd has both,
# but Databricks bills it more DBUs than its cheaper VM saves. The driver runs no tasks,
# so it skips local NVMe, but it needs four cores: on two, the Spark driver often misses
# its 300-second startup timeout. It needs 32 GB too: on 16 it ran in swap, and its full
# garbage collections paused every flow for seconds.
module "node_cluster_policy" {
  source = "../../modules/databricks/cluster-policy"

  name        = "centrum-pipeline-cluster-policy-${var.environment}"
  description = "Cluster policy for centrum pipeline with pre-installed libraries and cost controls"

  definition = jsonencode({
    cluster_type = {
      type   = "allowlist"
      values = ["all-purpose", "dlt"]
    }
    node_type_id = {
      type  = "fixed"
      value = "r6id.large"
    }
    driver_node_type_id = {
      type  = "fixed"
      value = "r7i.xlarge"
    }
    # Ranges above what the pipelines run, so workers can be added without a policy edit.
    num_workers = {
      type       = "range"
      minValue   = 1
      maxValue   = 8
      isOptional = true
    }
    "autoscale.min_workers" = {
      type       = "range"
      minValue   = 1
      maxValue   = 8
      isOptional = true
    }
    "autoscale.max_workers" = {
      type       = "range"
      minValue   = 1
      maxValue   = 8
      isOptional = true
    }
    # The spot settings the workspace applied by default, pinned so they cannot drift:
    # workers on spot, falling back to on-demand, behind an on-demand driver.
    "aws_attributes.availability" = {
      type  = "fixed"
      value = "SPOT_WITH_FALLBACK"
    }
    "aws_attributes.first_on_demand" = {
      type  = "fixed"
      value = 1
    }
    "aws_attributes.zone_id" = {
      type  = "fixed"
      value = "auto"
    }
    "aws_attributes.spot_bid_price_percent" = {
      type  = "fixed"
      value = 100
    }
  })

  permissions = [
    {
      service_principal_name = local.node_service_principal_application_id
      permission_level       = "CAN_USE"
    },
    {
      service_principal_name = local.github_cicd_service_principal_application_id
      permission_level       = "CAN_USE"
    }
  ]

  providers = {
    databricks.workspace = databricks.workspace
  }
}

# The macro tasks mostly wait on the sandbox over HTTP, so cores are bought as task
# slots at the lowest price. Each slot keeps three requests in flight, and the slots
# stay within the sandbox's reserved concurrency, which is why the worker is fixed. The
# driver takes four cores for the same startup timeout as Centrum's.
module "macro_cluster_policy" {
  source = "../../modules/databricks/cluster-policy"

  name        = "macro-pipeline-cluster-policy-${var.environment}"
  description = "Cluster policy for the macro execution pipeline with pre-installed libraries and cost controls"

  definition = jsonencode({
    cluster_type = {
      type   = "allowlist"
      values = ["all-purpose", "dlt"]
    }
    node_type_id = {
      type  = "fixed"
      value = "r5a.large"
    }
    driver_node_type_id = {
      type  = "fixed"
      value = "m7i.xlarge"
    }
    num_workers = {
      type  = "fixed"
      value = 1
    }
    "aws_attributes.availability" = {
      type  = "fixed"
      value = "SPOT_WITH_FALLBACK"
    }
    "aws_attributes.first_on_demand" = {
      type  = "fixed"
      value = 1
    }
    "aws_attributes.zone_id" = {
      type  = "fixed"
      value = "auto"
    }
    "aws_attributes.spot_bid_price_percent" = {
      type  = "fixed"
      value = 100
    }
  })

  permissions = [
    {
      service_principal_name = local.node_service_principal_application_id
      permission_level       = "CAN_USE"
    },
    {
      service_principal_name = local.github_cicd_service_principal_application_id
      permission_level       = "CAN_USE"
    }
  ]

  providers = {
    databricks.workspace = databricks.workspace
  }
}

# Create Slack notification destination
module "slack_notification_destination" {
  source = "../../modules/databricks/notification-destination"

  display_name      = "slack-notifications-${var.environment}"
  slack_webhook_url = local.slack_webhooks.databricks

  providers = {
    databricks.workspace = databricks.workspace
  }
}

# Create secret scope for Event Hooks
module "event_hooks_secret_scope" {
  source = "../../modules/databricks/secret_scope"

  scope_name = "event-hooks-${var.environment}"

  secrets = {
    "slack-webhook-url" = local.slack_webhooks.databricks
    "databricks-host"   = var.databricks_host
  }

  # Grant access to service principal for Event Hooks
  acl_principals  = [local.node_service_principal_application_id]
  acl_permissions = ["READ"]

  providers = {
    databricks.workspace = databricks.workspace
  }
}

# Create storage credential for accessing centralized metastore
module "storage_credential" {
  source = "../../modules/databricks/workspace-storage-credential"

  credential_name = "open-jii-${var.environment}-metastore-access"
  role_name       = "open-jii-${var.environment}-uc-access"
  environment     = var.environment
  bucket_name     = var.centralized_metastore_bucket_name
  isolation_mode  = "ISOLATION_MODE_OPEN"
  additional_policy_arns = [
    module.iot_core.databricks_large_iot_read_policy_arn,
    module.iot_core.databricks_device_lifecycle_read_policy_arn,
    module.metrics_forwarder.databricks_write_policy_arn,
    module.data_exports.databricks_write_policy_arn,
    aws_iam_policy.databricks_file_events.arn,
  ]
  additional_bucket_access = {
    lakehouse-backups = { bucket_name = module.lakehouse_backup_s3.bucket_id }
    pipeline-logs     = { bucket_name = module.pipeline_logs_s3.bucket_id }
  }

  providers = {
    databricks.workspace = databricks.workspace
  }
}

# What Databricks needs to run file events for the large payload and device lifecycle locations: it
# creates an SNS topic and an SQS queue named csms-* for each, and points the bucket's notifications
# at the topic. The statements are Databricks' own, narrowed to this account, region and two buckets.
resource "aws_iam_policy" "databricks_file_events" {
  name = "open-jii-${var.environment}-databricks-file-events"

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid    = "ManagedFileEventsSetupStatement"
        Effect = "Allow"
        Action = [
          "s3:GetBucketNotification",
          "s3:PutBucketNotification",
          "sns:ListSubscriptionsByTopic",
          "sns:GetTopicAttributes",
          "sns:SetTopicAttributes",
          "sns:CreateTopic",
          "sns:TagResource",
          "sns:Publish",
          "sns:Subscribe",
          "sqs:CreateQueue",
          "sqs:DeleteMessage",
          "sqs:ReceiveMessage",
          "sqs:SendMessage",
          "sqs:GetQueueUrl",
          "sqs:GetQueueAttributes",
          "sqs:SetQueueAttributes",
          "sqs:TagQueue",
          "sqs:ChangeMessageVisibility",
          "sqs:PurgeQueue",
        ]
        Resource = [
          module.large_iot_s3.bucket_arn,
          module.iot_raw_archive_s3.bucket_arn,
          "arn:aws:sqs:${var.aws_region}:${data.aws_caller_identity.current.account_id}:csms-*",
          "arn:aws:sns:${var.aws_region}:${data.aws_caller_identity.current.account_id}:csms-*",
        ]
      },
      {
        Sid      = "ManagedFileEventsListStatement"
        Effect   = "Allow"
        Action   = ["sqs:ListQueueTags"]
        Resource = "arn:aws:sqs:${var.aws_region}:${data.aws_caller_identity.current.account_id}:csms-*"
      },
      # AWS has no resource type for listing queues or topics, so these take "*" and the region instead.
      {
        Sid      = "ManagedFileEventsListAllStatement"
        Effect   = "Allow"
        Action   = ["sqs:ListQueues", "sns:ListTopics"]
        Resource = "*"
        Condition = {
          StringEquals = { "aws:RequestedRegion" = var.aws_region }
        }
      },
      {
        Sid    = "ManagedFileEventsTeardownStatement"
        Effect = "Allow"
        Action = ["sns:Unsubscribe", "sns:DeleteTopic", "sqs:DeleteQueue"]
        Resource = [
          "arn:aws:sqs:${var.aws_region}:${data.aws_caller_identity.current.account_id}:csms-*",
          "arn:aws:sns:${var.aws_region}:${data.aws_caller_identity.current.account_id}:csms-*",
        ]
      },
    ]
  })
}

# Create external location for this environment
module "external_location" {
  source = "../../modules/databricks/external-location"

  external_location_name  = "external-${var.environment}"
  bucket_name             = var.centralized_metastore_bucket_name
  external_location_path  = "external/${var.environment}"
  storage_credential_name = module.storage_credential.storage_credential_name
  environment             = var.environment
  comment                 = "External location for ${var.environment} environment data"
  isolation_mode          = "ISOLATION_MODE_ISOLATED"

  grants = {
    node_service_principal = {
      principal = local.node_service_principal_application_id
      privileges = [
        "READ_FILES",
        "WRITE_FILES"
      ]
    }
  }

  providers = {
    databricks.workspace = databricks.workspace
  }

  depends_on = [module.storage_credential]
}

module "large_iot_external_location" {
  source = "../../modules/databricks/external-location"

  external_location_name  = "large-iot-${var.environment}"
  bucket_name             = module.large_iot_s3.bucket_id
  external_location_path  = ""
  storage_credential_name = module.storage_credential.storage_credential_name
  environment             = var.environment
  comment                 = "External location for large IoT payloads (>128 KB) uploaded via pre-signed URL"
  isolation_mode          = "ISOLATION_MODE_ISOLATED"
  read_only               = true
  enable_file_events      = true

  grants = {
    node_service_principal = {
      principal  = local.node_service_principal_application_id
      privileges = ["READ_FILES"]
    }
  }

  providers = {
    databricks.workspace = databricks.workspace
  }

  depends_on = [module.storage_credential]
}

module "device_lifecycle_external_location" {
  source = "../../modules/databricks/external-location"

  external_location_name  = "device-lifecycle-events-${var.environment}"
  bucket_name             = module.iot_raw_archive_s3.bucket_id
  external_location_path  = "device-lifecycle-events"
  storage_credential_name = module.storage_credential.storage_credential_name
  environment             = var.environment
  comment                 = "External location for AWS IoT lifecycle (presence) events archived by the lifecycle topic rule"
  isolation_mode          = "ISOLATION_MODE_ISOLATED"
  read_only               = true
  enable_file_events      = true

  grants = {
    node_service_principal = {
      principal  = local.node_service_principal_application_id
      privileges = ["READ_FILES"]
    }
  }

  providers = {
    databricks.workspace = databricks.workspace
  }

  depends_on = [module.storage_credential]
}

# webhook_api_key_id and webhook_secret are set with `pnpm secrets:set`.
module "experiment_secret_scope" {
  source = "../../modules/databricks/secret_scope"

  scope_name = "node-webhook-secret-scope-${var.environment}"
  secrets = {
    webhook_base_url = "https://${module.route53.api_domain}"
  }

  acl_principals  = [local.node_service_principal_application_id]
  acl_permissions = ["READ"]

  providers = {
    databricks.workspace = databricks.workspace
  }
}

module "backend_warehouse" {
  source = "../../modules/databricks/sql-warehouse"

  name = "Backend API"

  providers = {
    databricks.workspace = databricks.workspace
  }
}

# For people's own queries, which would otherwise keep the backend's warehouse awake.
module "investigations_warehouse" {
  source = "../../modules/databricks/sql-warehouse"

  name           = "Investigations"
  can_use_groups = ["users"]

  providers = {
    databricks.workspace = databricks.workspace
  }
}

module "databricks_catalog" {
  source       = "../../modules/databricks/catalog"
  catalog_name = "open_jii_${var.environment}"

  external_bucket_id     = var.centralized_metastore_bucket_name
  external_location_path = "external/${var.environment}"
  isolation_mode         = "ISOLATED"

  grants = {
    node_service_principal = {
      principal = local.node_service_principal_application_id
      privileges = [
        "BROWSE",
        "CREATE_FUNCTION",
        "CREATE_MATERIALIZED_VIEW",
        "CREATE_MODEL",
        "CREATE_MODEL_VERSION",
        "CREATE_SCHEMA",
        "CREATE_TABLE",
        "CREATE_VOLUME",
        "READ_VOLUME",
        "SELECT",
        "USE_CATALOG",
        "USE_SCHEMA"
      ]
    }

    # Read-only access for the jii-data-platform deploy SP, which runs the
    # analyst gold pipelines in the sandbox workspace. grebbedijk-ambit-2026-gold
    # reads centrum.enriched_experiment_raw_data from here cross-catalog.
    #
    # These privileges are already live — this block only stops them being
    # undeclared drift. They were granted by hand and have survived purely
    # because nothing authoritative covers the catalog securable. The equivalent
    # prod grant lived at SCHEMA level instead, where the authoritative
    # `databricks_grants.centrum_schema` reclaimed it on 2026-08-20 and took two
    # pipelines down for eight days. Same access, different level, opposite
    # outcome — so it is written down here before someone rediscovers that.
    data_platform_deploy_sp = {
      principal = var.data_platform_sp_application_id
      privileges = [
        "BROWSE",
        "SELECT",
        "USE_CATALOG",
        "USE_SCHEMA"
      ]
    }
  }

  providers = {
    databricks.workspace = databricks.workspace
  }
}

resource "databricks_grants" "centrum_schema" {
  provider = databricks.workspace
  schema   = "${module.databricks_catalog.catalog_name}.centrum"

  grant {
    principal = local.node_service_principal_application_id
    privileges = [
      "USE_SCHEMA",
      "CREATE_TABLE",
      "CREATE_MATERIALIZED_VIEW",
      "CREATE_VOLUME",
      "SELECT",
      "MODIFY",
    ]
  }

  depends_on = [module.databricks_catalog]
}

module "centrum_pipeline" {
  source = "../../modules/databricks/pipeline"

  name         = "Centrum-DLT-Pipeline-DEV"
  schema_name  = "centrum"
  catalog_name = module.databricks_catalog.catalog_name

  notebook_paths = concat([
    # bronze
    "/Workspace/Shared/.bundle/open-jii/dev/notebooks/src/pipelines/centrum/bronze/raw_data",
    "/Workspace/Shared/.bundle/open-jii/dev/notebooks/src/pipelines/centrum/bronze/raw_imported_data",
    "/Workspace/Shared/.bundle/open-jii/dev/notebooks/src/pipelines/centrum/bronze/raw_uploaded_data",
    "/Workspace/Shared/.bundle/open-jii/dev/notebooks/src/pipelines/centrum/bronze/raw_large_data",
    "/Workspace/Shared/.bundle/open-jii/dev/notebooks/src/pipelines/centrum/bronze/raw_device_lifecycle_events",
    # silver
    "/Workspace/Shared/.bundle/open-jii/dev/notebooks/src/pipelines/centrum/silver/clean_data",
    "/Workspace/Shared/.bundle/open-jii/dev/notebooks/src/pipelines/centrum/silver/clean_device_lifecycle_events",
    # gold
    "/Workspace/Shared/.bundle/open-jii/dev/notebooks/src/pipelines/centrum/gold/experiment_raw_data",
    "/Workspace/Shared/.bundle/open-jii/dev/notebooks/src/pipelines/centrum/gold/experiment_devices",
    "/Workspace/Shared/.bundle/open-jii/dev/notebooks/src/pipelines/centrum/gold/experiment_uploaded_data",
    "/Workspace/Shared/.bundle/open-jii/dev/notebooks/src/pipelines/centrum/gold/experiment_table_metadata",
    "/Workspace/Shared/.bundle/open-jii/dev/notebooks/src/pipelines/centrum/gold/experiment_contributors",
    "/Workspace/Shared/.bundle/open-jii/dev/notebooks/src/pipelines/centrum/gold/bridge_experiment_contributor",
    "/Workspace/Shared/.bundle/open-jii/dev/notebooks/src/pipelines/centrum/gold/bridge_experiment_device",
    "/Workspace/Shared/.bundle/open-jii/dev/notebooks/src/pipelines/centrum/gold/experiment_device_keys",
    "/Workspace/Shared/.bundle/open-jii/dev/notebooks/src/pipelines/centrum/gold/experiment_raw_data_schemas",
    "/Workspace/Shared/.bundle/open-jii/dev/notebooks/src/pipelines/centrum/gold/experiment_uploaded_data_schemas",
    "/Workspace/Shared/.bundle/open-jii/dev/notebooks/src/pipelines/centrum/gold/sources",
    # event hooks
    "/Workspace/Shared/.bundle/open-jii/dev/notebooks/src/pipelines/centrum/hooks",
  ], local.centrum_feed_notebooks, local.ingest_healthcheck_notebooks)

  # Use Databricks per-flow trigger defaults; notebooks may override individual tables.
  configuration = merge({
    "CATALOG_NAME"                    = module.databricks_catalog.catalog_name
    "BRONZE_TABLE"                    = "raw_data"
    "SILVER_TABLE"                    = "clean_data"
    "RAW_KINESIS_TABLE"               = "raw_kinesis_data"
    "KINESIS_STREAM_NAME"             = module.kinesis.kinesis_stream_name
    "SERVICE_CREDENTIAL_NAME"         = "unity-catalog-kinesis-role-${var.environment}"
    "CHECKPOINT_PATH"                 = "/Volumes/${module.databricks_catalog.catalog_name}/centrum/checkpoints/kinesis"
    "ENVIRONMENT"                     = var.environment
    "MONITORING_SLACK_CHANNEL"        = var.slack_channel
    "LARGE_IOT_S3_PATH"               = "s3://${module.large_iot_s3.bucket_id}/"
    "DEVICE_LIFECYCLE_EVENTS_S3_PATH" = "s3://${module.iot_raw_archive_s3.bucket_id}/device-lifecycle-events/"
    "AUTO_LOADER_FILE_EVENTS"         = "true"
    # One shared Python REPL for all 17 notebooks; per-notebook REPLs exhaust a 16 GB driver
    "pipelines.enableSharedReplsForAllPythonPipeline" = "true"
    # Opts the pipeline into the default publishing mode, which cannot be undone.
    "pipelines.enableDPMForExistingPipeline" = "true"
  }, local.serving_store_feed_settings)

  # Neither AUTO CDC nor expectations, so CORE is enough.
  edition = "CORE"

  continuous_mode = true
  # Production mode restarts the cluster and retries after a recoverable failure.
  development_mode = false
  serverless       = false

  node_type_id        = "r6id.large"
  driver_node_type_id = "r7i.xlarge"
  num_workers         = 1
  policy_id           = module.node_cluster_policy.policy_id

  environment_dependencies = local.pipeline_wheels

  spark_conf = {
    # Streaming skips AQE, so shuffles run at one per worker core.
    "spark.sql.shuffle.partitions" = "2"
    # Adds the Python and other processes' memory to the driver's metrics, which the
    # JVM heap figures leave out.
    "spark.executor.processTreeMetrics.enabled" = "true"
    # Databricks' default heap, about 80% of the node, left its own services too little
    # and the driver swapped. The heap holds about 6 GB after a full collection.
    "spark.driver.memory" = "12g"
  }

  # A class histogram in the GC log at every full collection, to find what the driver's
  # heap keeps growing with. The environment variable adds the option without touching
  # Databricks' own driver JVM options. Diagnostic: remove once the growth is explained.
  spark_env_vars = {
    JAVA_TOOL_OPTIONS = "-Xlog:gc+classhisto=trace"
  }
  cluster_log_volume_path = "${module.cluster_logs_volume.volume_path}/centrum"

  run_as = {
    service_principal_name = local.node_service_principal_application_id
  }

  permissions = [
    {
      principal_application_id = local.node_service_principal_application_id
      permission_level         = "CAN_RUN"
    },
    {
      principal_application_id = local.github_cicd_service_principal_application_id
      permission_level         = "CAN_MANAGE"
    }
  ]

  providers = {
    databricks.workspace = databricks.workspace
  }

  depends_on = [module.node_cluster_policy, databricks_grants.centrum_schema]
}

# Macro execution is a separate deployment, not a separate domain: it publishes
# experiment_macro_data and its schema samples into centrum like any other gold
# table. It runs on its own compute because a Spark task waits on the sandbox
# over HTTP, and sharing centrum's cluster meant those tasks held the
# slots the Kinesis reader needs for its prefetch job.
module "macro_execution_pipeline" {
  source = "../../modules/databricks/pipeline"

  name         = "Macro-Execution-DLT-Pipeline-DEV"
  schema_name  = "centrum"
  catalog_name = module.databricks_catalog.catalog_name

  notebook_paths = concat([
    "/Workspace/Shared/.bundle/open-jii/dev/notebooks/src/pipelines/macros/experiment_macro_data",
    "/Workspace/Shared/.bundle/open-jii/dev/notebooks/src/pipelines/macros/experiment_macro_data_schemas",
  ], local.macro_feed_notebooks)

  configuration = merge({
    "MACRO_MAX_FILES_PER_TRIGGER" = "16"
    "MACRO_MAX_BYTES_PER_TRIGGER" = "16777216"
    "MACRO_EXECUTION_PARTITIONS"  = "16"
    "CATALOG_NAME"                = module.databricks_catalog.catalog_name
    "CENTRUM_SCHEMA_NAME"         = "centrum"
    "ENVIRONMENT"                 = var.environment
    # Lets the macro results id widen from INT to BIGINT in place. Set on one table only, the
    # tables that stream from it refuse the new type and the update stops.
    "pipelines.enableTypeWidening" = "true"
    # Opts the pipeline into the default publishing mode, which cannot be undone.
    "pipelines.enableDPMForExistingPipeline" = "true"
  }, local.serving_store_feed_settings)

  # Neither AUTO CDC nor expectations, so CORE is enough.
  edition = "CORE"

  continuous_mode  = true
  development_mode = false
  serverless       = false

  node_type_id        = "r5a.large"
  driver_node_type_id = "m7i.xlarge"
  num_workers         = 1
  policy_id           = module.macro_cluster_policy.policy_id

  environment_dependencies = local.pipeline_wheels

  spark_conf = {
    # Streaming skips AQE, so shuffles run at one per worker core.
    "spark.sql.shuffle.partitions" = "2"
    # Adds the Python and other processes' memory to the driver's metrics, which the
    # JVM heap figures leave out.
    "spark.executor.processTreeMetrics.enabled" = "true"
    # Databricks' default heap, about 80% of the node, left its own services too little
    # and the driver swapped. The heap holds 2 to 4 GB between collections.
    "spark.driver.memory" = "5g"
  }
  cluster_log_volume_path = "${module.cluster_logs_volume.volume_path}/macro"

  run_as = {
    service_principal_name = local.node_service_principal_application_id
  }

  permissions = [
    {
      principal_application_id = local.node_service_principal_application_id
      permission_level         = "CAN_RUN"
    },
    {
      principal_application_id = local.github_cicd_service_principal_application_id
      permission_level         = "CAN_MANAGE"
    }
  ]

  providers = {
    databricks.workspace = databricks.workspace
  }

  depends_on = [module.macro_cluster_policy, module.centrum_pipeline]
}

# Centrum and the macro pipeline stay continuous, so inside the hours dev behaves as prod does.
# Nothing else starts them: a stopped continuous pipeline waits for a start or a change to its settings.
module "pipeline_hours" {
  source = "../../modules/databricks/job"

  name        = "Pipeline-Hours-DEV"
  description = "Starts the always-on pipelines on weekday mornings and stops them in the evening"

  # On the hour and the half hour at the start, at the stop, and at 01:00 for a pipeline that a
  # deploy or a person started after hours. The half hours are for the macro pipeline.
  # Format: "seconds minutes hours day-of-month month day-of-week"
  schedule          = "0 0/30 1,${local.pipeline_hours.start_hour},${local.pipeline_hours.stop_hour} * * ?"
  schedule_timezone = local.pipeline_hours.timezone

  max_concurrent_runs           = 1
  use_serverless                = true
  continuous                    = false
  serverless_performance_target = "STANDARD"

  run_as = {
    service_principal_name = local.node_service_principal_application_id
  }

  task_retry_config = {
    retries                   = 2
    min_retry_interval_millis = 60000
    retry_on_timeout          = true
  }

  environments = [
    {
      environment_key = "pipeline_hours"
      spec = {
        environment_version = "4"
        dependencies = [
          "/Workspace/Shared/.bundle/open-jii/${var.environment}/artifacts/.internal/openjii-0.1.0-py3-none-any.whl"
        ]
      }
    }
  ]

  tasks = [
    {
      key           = "keep_pipeline_hours"
      task_type     = "notebook"
      compute_type  = "serverless"
      notebook_path = "/Workspace/Shared/.bundle/open-jii/dev/notebooks/src/tasks/pipeline_hours_task"

      parameters = {
        # Minutes behind the hours. The macro pipeline reads what Centrum writes, so it starts once
        # Centrum is up and stops once it has worked through what Centrum left.
        "PIPELINES" = jsonencode({
          (module.centrum_pipeline.pipeline_id)         = 0
          (module.macro_execution_pipeline.pipeline_id) = 30
        })
        "START_HOUR" = tostring(local.pipeline_hours.start_hour)
        "STOP_HOUR"  = tostring(local.pipeline_hours.stop_hour)
        "TIMEZONE"   = local.pipeline_hours.timezone
      }
    }
  ]

  # A missed start leaves dev without new data for the day, so a failed run has to reach someone.
  webhook_notifications = {
    on_failure = [
      module.slack_notification_destination.notification_destination_id
    ]
  }

  permissions = [
    {
      principal_application_id = local.node_service_principal_application_id
      permission_level         = "CAN_MANAGE_RUN"
    },
    {
      principal_application_id = local.github_cicd_service_principal_application_id
      permission_level         = "CAN_MANAGE"
    }
  ]

  providers = {
    databricks.workspace = databricks.workspace
  }
}

module "metrics_pipeline" {
  source = "../../modules/databricks/pipeline"

  name         = "Metrics-DLT-Pipeline-DEV"
  schema_name  = "metrics"
  catalog_name = module.databricks_catalog.catalog_name

  notebook_paths = [
    "/Workspace/Shared/.bundle/open-jii/dev/notebooks/src/pipelines/metrics/platform_totals",
    "/Workspace/Shared/.bundle/open-jii/dev/notebooks/src/pipelines/metrics/daily_activity",
    "/Workspace/Shared/.bundle/open-jii/dev/notebooks/src/pipelines/metrics/family_totals",
    "/Workspace/Shared/.bundle/open-jii/dev/notebooks/src/pipelines/metrics/hourly_activity",
    "/Workspace/Shared/.bundle/open-jii/dev/notebooks/src/pipelines/metrics/activity_windows",
    "/Workspace/Shared/.bundle/open-jii/dev/notebooks/src/pipelines/metrics/parameter_stats",
    "/Workspace/Shared/.bundle/open-jii/dev/notebooks/src/pipelines/metrics/pool_facts",
    "/Workspace/Shared/.bundle/open-jii/dev/notebooks/src/pipelines/metrics/daily_activity_by_experiment",
    "/Workspace/Shared/.bundle/open-jii/dev/notebooks/src/pipelines/metrics/experiment_contributors_window",
    "/Workspace/Shared/.bundle/open-jii/dev/notebooks/src/pipelines/metrics/experiment_devices_window",
    "/Workspace/Shared/.bundle/open-jii/dev/notebooks/src/pipelines/metrics/daily_activity_by_resource",
    # ops: read by the heartbeat export, never by the public endpoint
    "/Workspace/Shared/.bundle/open-jii/dev/notebooks/src/pipelines/metrics/ops_device_silence",
    "/Workspace/Shared/.bundle/open-jii/dev/notebooks/src/pipelines/metrics/ops_ingest_quality",
  ]

  environment_dependencies = [
    "/Workspace/Shared/.bundle/open-jii/${var.environment}/artifacts/.internal/openjii-0.1.0-py3-none-any.whl",
  ]

  configuration = {
    "CATALOG_NAME"        = module.databricks_catalog.catalog_name
    "CENTRUM_SCHEMA_NAME" = "centrum"
    "SILVER_TABLE"        = "clean_data"
    "BRONZE_TABLE"        = "raw_data"
    # Opts the pipeline into the default publishing mode, which cannot be undone.
    "pipelines.enableDPMForExistingPipeline" = "true"
  }

  continuous_mode  = false
  development_mode = true
  serverless       = true

  run_as = {
    service_principal_name = local.node_service_principal_application_id
  }

  permissions = [
    {
      principal_application_id = local.node_service_principal_application_id
      permission_level         = "CAN_RUN"
    },
    {
      principal_application_id = local.github_cicd_service_principal_application_id
      permission_level         = "CAN_MANAGE"
    }
  ]

  providers = {
    databricks.workspace = databricks.workspace
  }

  depends_on = [databricks_grants.centrum_schema]
}

module "metrics_pipeline_scheduler" {
  source = "../../modules/databricks/job"

  name        = "Metrics-Pipeline-Scheduler-DEV"
  description = "Triggers the public metrics pipeline refresh"

  # Hourly, which is how often the backend reads the figures, at half past while the pipelines run.
  # The heartbeat export reads the tables' age at about five and 35 past, so a healthy refresh is
  # read at about 30 or 60 minutes and a missed last one passes 90 before the night. Nobody reads
  # dev's public metrics overnight.
  # Format: "seconds minutes hours day-of-month month day-of-week"
  schedule          = "0 30 ${local.pipeline_hours.start_hour}-${local.pipeline_hours.stop_hour} * * ?"
  schedule_timezone = local.pipeline_hours.timezone

  max_concurrent_runs           = 1
  use_serverless                = true
  continuous                    = false
  serverless_performance_target = "PERFORMANCE_OPTIMIZED"

  run_as = {
    service_principal_name = local.node_service_principal_application_id
  }

  task_retry_config = {
    retries                   = 2
    min_retry_interval_millis = 60000
    retry_on_timeout          = true
  }

  tasks = [
    {
      key         = "trigger_metrics_pipeline"
      task_type   = "pipeline"
      pipeline_id = module.metrics_pipeline.pipeline_id
    }
  ]

  # The metrics pipeline only ever runs through this job, so job-level failure
  # notifications cover every run; no in-pipeline event hook needed.
  webhook_notifications = {
    on_failure = [
      module.slack_notification_destination.notification_destination_id
    ]
  }

  permissions = [
    {
      principal_application_id = local.node_service_principal_application_id
      permission_level         = "CAN_MANAGE_RUN"
    },
    {
      principal_application_id = local.github_cicd_service_principal_application_id
      permission_level         = "CAN_MANAGE"
    }
  ]

  providers = {
    databricks.workspace = databricks.workspace
  }

  depends_on = [module.metrics_pipeline]
}

# The heartbeat export runs on its own schedule rather than as a second task on the
# metrics scheduler.
#
# Measured on dev: the pipeline task takes 575s and the export adds 421s, of which 216s
# is serverless environment setup. Together that is 997s against a 900s schedule, so
# every other run was skipped for maximum concurrent runs and each skip raised a job
# failure notification.
#
# Decoupling also makes the dead-man honest. As a dependent task the export could not
# write when the parent run was skipped, so collector silence and scheduler skew were
# indistinguishable. Standing alone, its absence means the collector is gone.
module "metrics_heartbeat_export" {
  source = "../../modules/databricks/job"

  name        = "Metrics-Heartbeat-Export-DEV"
  description = "Exports lakehouse observability and usage signals for the platform heartbeat"

  # Every half hour from the pipelines' start until an hour after their stop, so the last runs
  # count the half hour the macro pipeline stops in. Weekends too, because each run reports the
  # previous day's Databricks spend. Overnight there is nothing to count, and the alerts and the
  # status page expect the silence.
  schedule          = "0 0/30 ${local.pipeline_hours.start_hour}-${local.pipeline_hours.stop_hour + 1} * * ?"
  schedule_timezone = local.pipeline_hours.timezone

  max_concurrent_runs           = 1
  use_serverless                = true
  continuous                    = false
  serverless_performance_target = "STANDARD"

  run_as = {
    service_principal_name = local.node_service_principal_application_id
  }

  task_retry_config = {
    retries                   = 1
    min_retry_interval_millis = 60000
    retry_on_timeout          = true
  }

  environments = [
    {
      environment_key = "heartbeat"
      spec = {
        environment_version = "4"
        dependencies = [
          "/Workspace/Shared/.bundle/open-jii/${var.environment}/artifacts/.internal/openjii-0.1.0-py3-none-any.whl"
        ]
      }
    }
  ]

  tasks = [
    {
      key           = "export_platform_heartbeat"
      task_type     = "notebook"
      compute_type  = "serverless"
      notebook_path = "/Workspace/Shared/.bundle/open-jii/dev/notebooks/src/tasks/metrics_heartbeat_task"

      parameters = {
        "CATALOG_NAME"   = module.databricks_catalog.catalog_name
        "CENTRAL_SCHEMA" = "centrum"
        "METRICS_SCHEMA" = "metrics"
        # Lowercase, unlike the other jobs: this value becomes the CloudWatch
        # Environment dimension, which the catalog and Grafana query as-is.
        "ENVIRONMENT"        = var.environment
        "HEARTBEAT_LOCATION" = "s3://${module.heartbeat_metrics_s3.bucket_id}"
        "PIPELINE_LOGS_PATH" = module.cluster_logs_volume.volume_path
        "COST_COMPONENTS"    = jsonencode(local.databricks_cost_components)
        "WORKSPACE_ID"       = tostring(local.databricks_workspace_id)
      }
    }
  ]

  # The export is the monitoring producer, so its own failures have to reach someone.
  # The dead-man covers silence; this covers a run that ran and threw.
  webhook_notifications = {
    on_failure = [
      module.slack_notification_destination.notification_destination_id
    ]
  }

  permissions = [
    {
      principal_application_id = local.node_service_principal_application_id
      permission_level         = "CAN_MANAGE_RUN"
    },
    {
      principal_application_id = local.github_cicd_service_principal_application_id
      permission_level         = "CAN_MANAGE"
    }
  ]

  providers = {
    databricks.workspace = databricks.workspace
  }

  depends_on = [module.heartbeat_external_location]
}

# Singular, so other principals' grants on the system catalog stay.
resource "databricks_grant" "node_system_catalog" {
  provider   = databricks.workspace
  catalog    = "system"
  principal  = local.node_service_principal_application_id
  privileges = ["USE_CATALOG"]
}

resource "databricks_grant" "node_system_billing" {
  provider   = databricks.workspace
  schema     = "system.billing"
  principal  = local.node_service_principal_application_id
  privileges = ["USE_SCHEMA", "SELECT"]
}

# Backups are kept apart from the metastore bucket that holds the data they copy.
module "lakehouse_backup_s3" {
  source      = "../../modules/s3"
  bucket_name = "open-jii-lakehouse-backups-${var.environment}"

  lifecycle_rules = [
    {
      id                                     = "expire-old-backup-versions"
      status                                 = "Enabled"
      transitions                            = []
      noncurrent_version_expiration_days     = 30
      expired_object_delete_marker           = true
      abort_incomplete_multipart_upload_days = 7
    }
  ]

  tags = {
    Environment = var.environment
    Project     = "open-jii"
    ManagedBy   = "terraform"
    Component   = "lakehouse-backups"
  }

  providers = {
    aws    = aws
    aws.dr = aws.dr
  }
}

module "lakehouse_backup_external_location" {
  source = "../../modules/databricks/external-location"

  external_location_name  = "lakehouse-backups-${var.environment}"
  bucket_name             = module.lakehouse_backup_s3.bucket_id
  external_location_path  = ""
  storage_credential_name = module.storage_credential.storage_credential_name
  environment             = var.environment
  comment                 = "External location for the lakehouse backups"
  isolation_mode          = "ISOLATION_MODE_ISOLATED"

  grants = {
    node_service_principal = {
      principal  = local.node_service_principal_application_id
      privileges = ["READ_FILES", "WRITE_FILES"]
    }
  }

  providers = {
    databricks.workspace = databricks.workspace
  }

  depends_on = [module.storage_credential]
}

module "centrum_backup_job" {
  source = "../../modules/databricks/job"

  name        = "Centrum-Backup-Job-DEV"
  description = "Backs up raw_data from centrum schema every 8 hours to dedicated backup location"

  # Schedule: Every 8 hours at 00:00, 08:00, and 16:00 UTC
  # Format: "seconds minutes hours day-of-month month day-of-week"
  schedule = "0 0 0,8,16 * * ?"

  max_concurrent_runs           = 1
  use_serverless                = true
  continuous                    = false
  serverless_performance_target = "STANDARD"

  run_as = {
    service_principal_name = local.node_service_principal_application_id
  }

  # Configure task retries
  task_retry_config = {
    retries                   = 2
    min_retry_interval_millis = 120000
    retry_on_timeout          = true
  }

  tasks = [
    {
      key           = "backup_centrum_raw_data"
      task_type     = "notebook"
      compute_type  = "serverless"
      notebook_path = "/Workspace/Shared/.bundle/open-jii/dev/notebooks/src/tasks/centrum_backup_task"

      parameters = {
        "CATALOG_NAME"    = module.databricks_catalog.catalog_name
        "CENTRAL_SCHEMA"  = "centrum"
        "SOURCE_TABLE"    = "raw_data"
        "BACKUP_LOCATION" = "s3://${module.lakehouse_backup_s3.bucket_id}/centrum_raw_data"
        "ENVIRONMENT"     = upper(var.environment)
      }
    }
  ]

  # Configure Slack notifications
  webhook_notifications = {
    on_failure = [
      module.slack_notification_destination.notification_destination_id
    ]
    on_start = [
      module.slack_notification_destination.notification_destination_id
    ]
  }

  permissions = [
    {
      principal_application_id = local.node_service_principal_application_id
      permission_level         = "CAN_MANAGE_RUN"
    },
    {
      principal_application_id = local.github_cicd_service_principal_application_id
      permission_level         = "CAN_MANAGE"
    }
  ]

  providers = {
    databricks.workspace = databricks.workspace
  }

  depends_on = [module.centrum_pipeline]
}

module "data_upload_job" {
  source = "../../modules/databricks/job"

  name        = "Data-Upload-Job-DEV"
  description = "Dispatches user-initiated data uploads (CSV, ambyte, …) to the right processor and writes parquet into the data-imports volume for the centrum pipeline to ingest"

  max_concurrent_runs           = 5
  use_serverless                = true
  continuous                    = false
  serverless_performance_target = "PERFORMANCE_OPTIMIZED"

  # Enable job queueing
  queue = {
    enabled = true
  }

  run_as = {
    service_principal_name = local.node_service_principal_application_id
  }

  # Environment configuration for serverless compute dependencies
  environments = [
    {
      environment_key = "data_upload"
      spec = {
        environment_version = "4"
        dependencies = [
          "/Workspace/Shared/.bundle/open-jii/${var.environment}/artifacts/.internal/ambyte-0.1.0-py3-none-any.whl",
          "/Workspace/Shared/.bundle/open-jii/${var.environment}/artifacts/.internal/openjii-0.1.0-py3-none-any.whl",
          "/Workspace/Shared/.bundle/open-jii/${var.environment}/artifacts/.internal/enrich-0.1.0-py3-none-any.whl"
        ]
      }
    }
  ]

  # Configure task retries
  task_retry_config = {
    retries                   = 2
    min_retry_interval_millis = 60000
    retry_on_timeout          = true
  }

  tasks = [
    {
      key           = "process_upload"
      task_type     = "notebook"
      compute_type  = "serverless"
      notebook_path = "/Workspace/Shared/.bundle/open-jii/dev/notebooks/src/tasks/data_upload_task"

      parameters = {
        SOURCE_KIND       = "{{SOURCE_KIND}}"
        EXPERIMENT_ID     = "{{EXPERIMENT_ID}}"
        UPLOAD_DIRECTORY  = "{{UPLOAD_DIRECTORY}}"
        UPLOAD_TABLE_ID   = "{{UPLOAD_TABLE_ID}}"
        UPLOAD_TABLE_NAME = "{{UPLOAD_TABLE_NAME}}"
        UPLOAD_ID         = "{{UPLOAD_ID}}"
        USER_ID           = "{{USER_ID}}"
        EXPERIMENT_NAME   = "{{EXPERIMENT_NAME}}"
        EXPERIMENT_SCHEMA = "{{EXPERIMENT_SCHEMA}}"
        YEAR_PREFIX       = "{{YEAR_PREFIX}}"
        CATALOG_NAME      = module.databricks_catalog.catalog_name
        ENVIRONMENT       = upper(var.environment)
      }
    }
  ]

  # Configure Slack notifications
  webhook_notifications = {
    on_failure = [
      module.slack_notification_destination.notification_destination_id
    ]
  }

  permissions = [
    {
      principal_application_id = local.node_service_principal_application_id
      permission_level         = "CAN_MANAGE_RUN"
    },
    {
      principal_application_id = local.github_cicd_service_principal_application_id
      permission_level         = "CAN_MANAGE"
    }
  ]

  providers = {
    databricks.workspace = databricks.workspace
  }
}

module "data_downloads_volume" {
  source = "../../modules/databricks/volume"

  catalog_name = module.databricks_catalog.catalog_name
  schema_name  = "centrum"
  volume_name  = "data-exports"
  comment      = "Managed volume for experiment data exports (CSV, NDJSON, JSON Array, Parquet, Excel)"

  grants = {
    node_service_principal = {
      principal  = local.node_service_principal_application_id
      privileges = ["READ_VOLUME", "WRITE_VOLUME"]
    }
  }

  providers = {
    databricks.workspace = databricks.workspace
  }

  depends_on = [databricks_grants.centrum_schema]
}

# Export files live in this environment's own bucket so the backend can sign
# GetObject URLs for them. Records expire after 30 days; the files a day later,
# since S3 counts from when each part was written and rounds up to midnight UTC
module "data_exports_s3" {
  source      = "../../modules/s3"
  bucket_name = "open-jii-data-exports-${var.environment}"

  enable_versioning = false

  lifecycle_rules = [
    {
      id                                     = "expire-data-exports"
      status                                 = "Enabled"
      transitions                            = []
      expiration_days                        = 31
      abort_incomplete_multipart_upload_days = 1
    }
  ]

  tags = {
    Environment = var.environment
    Project     = "open-jii"
    ManagedBy   = "terraform"
    Component   = "data-exports"
  }

  providers = {
    aws    = aws
    aws.dr = aws.dr
  }
}

module "data_exports" {
  source = "../../modules/data-exports"

  environment = var.environment
  bucket_arn  = module.data_exports_s3.bucket_arn
}

module "data_exports_external_location" {
  source = "../../modules/databricks/external-location"

  external_location_name  = "data-exports-${var.environment}"
  bucket_name             = module.data_exports_s3.bucket_id
  external_location_path  = ""
  storage_credential_name = module.storage_credential.storage_credential_name
  environment             = var.environment
  comment                 = "External location for experiment data export files"
  isolation_mode          = "ISOLATION_MODE_ISOLATED"

  providers = {
    databricks.workspace = databricks.workspace
  }

  depends_on = [module.storage_credential]
}

module "data_exports_volume" {
  source = "../../modules/databricks/volume"

  catalog_name     = module.databricks_catalog.catalog_name
  schema_name      = "centrum"
  volume_name      = "exports"
  storage_location = "s3://${module.data_exports_s3.bucket_id}/exports"
  comment          = "External volume for experiment data exports, written in parts with a manifest"

  grants = {
    node_service_principal = {
      principal  = local.node_service_principal_application_id
      privileges = ["READ_VOLUME", "WRITE_VOLUME"]
    }
  }

  providers = {
    databricks.workspace = databricks.workspace
  }

  depends_on = [databricks_grants.centrum_schema, module.data_exports_external_location]
}

module "data_imports_volume" {
  source = "../../modules/databricks/volume"

  catalog_name = module.databricks_catalog.catalog_name
  schema_name  = "centrum"
  volume_name  = "data-imports"
  comment      = "Managed volume for experiment data imports"

  grants = {
    node_service_principal = {
      principal  = local.node_service_principal_application_id
      privileges = ["READ_VOLUME", "WRITE_VOLUME"]
    }
  }

  providers = {
    databricks.workspace = databricks.workspace
  }

  depends_on = [databricks_grants.centrum_schema]
}

module "data_legacy_volume" {
  source = "../../modules/databricks/volume"

  catalog_name = module.databricks_catalog.catalog_name
  schema_name  = "centrum"
  volume_name  = "data-legacy"
  comment      = "Managed volume for experiment legacy data"

  grants = {
    node_service_principal = {
      principal  = local.node_service_principal_application_id
      privileges = ["READ_VOLUME", "WRITE_VOLUME"]
    }
  }

  providers = {
    databricks.workspace = databricks.workspace
  }

  depends_on = [databricks_grants.centrum_schema]
}

# The heartbeat reads only the latest hours of these logs, and two weeks covers looking back at an
# incident.
module "pipeline_logs_s3" {
  source      = "../../modules/s3"
  bucket_name = "open-jii-pipeline-logs-${var.environment}"

  enable_versioning = false

  lifecycle_rules = [
    {
      id                                     = "expire-pipeline-logs"
      status                                 = "Enabled"
      transitions                            = []
      expiration_days                        = 14
      abort_incomplete_multipart_upload_days = 7
    }
  ]

  tags = {
    Environment = var.environment
    Project     = "open-jii"
    ManagedBy   = "terraform"
    Component   = "pipeline-logs"
  }

  providers = {
    aws    = aws
    aws.dr = aws.dr
  }
}

module "pipeline_logs_external_location" {
  source = "../../modules/databricks/external-location"

  external_location_name  = "pipeline-logs-${var.environment}"
  bucket_name             = module.pipeline_logs_s3.bucket_id
  external_location_path  = ""
  storage_credential_name = module.storage_credential.storage_credential_name
  environment             = var.environment
  comment                 = "External location for the classic pipeline clusters' logs"
  isolation_mode          = "ISOLATION_MODE_ISOLATED"

  providers = {
    databricks.workspace = databricks.workspace
  }

  depends_on = [module.storage_credential]
}

module "cluster_logs_volume" {
  source = "../../modules/databricks/volume"

  catalog_name     = module.databricks_catalog.catalog_name
  schema_name      = "centrum"
  volume_name      = "cluster-logs"
  storage_location = "s3://${module.pipeline_logs_s3.bucket_id}/cluster-logs"
  comment          = "Driver and worker logs of the classic pipeline clusters, which are otherwise lost when a cluster ends"

  grants = {
    node_service_principal = {
      principal  = local.node_service_principal_application_id
      privileges = ["READ_VOLUME", "WRITE_VOLUME"]
    }
  }

  providers = {
    databricks.workspace = databricks.workspace
  }

  depends_on = [databricks_grants.centrum_schema, module.pipeline_logs_external_location]
}

# ──────────────────────────────────────────────────────────────────────────────
# Centrum schema tables
# ──────────────────────────────────────────────────────────────────────────────

module "openjii_project_transfer_requests_table" {
  source = "../../modules/databricks/sql-table"

  catalog_name = module.databricks_catalog.catalog_name
  schema_name  = "centrum"
  name         = "openjii_project_transfer_requests"
  table_type   = "MANAGED"
  comment      = "Delta table for user requests with status tracking"

  columns = [
    { name = "request_id", type = "STRING", comment = "UUID" },
    { name = "user_id", type = "STRING", comment = "openJII user ID" },
    { name = "user_email", type = "STRING", comment = "Derived from authenticated user; user-input" },
    { name = "source_platform", type = "STRING", comment = "e.g. \"photosynq\"" },
    { name = "project_id_old", type = "STRING" },
    { name = "project_url_old", type = "STRING" },
    { name = "status", type = "STRING" },
    { name = "requested_at", type = "TIMESTAMP" },
    { name = "experiment_id", type = "STRING" },
    { name = "protocol_id", type = "STRING" },
    { name = "macro_id", type = "STRING" },
    { name = "macro_filename", type = "STRING" },
    { name = "macro_name", type = "STRING" },
    { name = "flow_id", type = "STRING" },
  ]

  grants = {
    node_service_principal = {
      principal  = local.node_service_principal_application_id
      privileges = ["SELECT", "MODIFY"]
    }
  }

  providers = {
    databricks.workspace = databricks.workspace
  }

  depends_on = [databricks_grants.centrum_schema]
}

module "experiment_annotations_table" {
  source = "../../modules/databricks/sql-table"

  catalog_name = module.databricks_catalog.catalog_name
  schema_name  = "centrum"
  name         = "experiment_annotations"
  table_type   = "MANAGED"
  comment      = "Stores annotations related to various experiments conducted by users"

  columns = [
    { name = "id", type = "STRING" },
    { name = "experiment_id", type = "STRING" },
    { name = "user_id", type = "STRING" },
    # No longer written: the enriched views name an author from contributor_profiles.
    { name = "user_name", type = "STRING" },
    { name = "table_name", type = "STRING" },
    { name = "row_id", type = "STRING" },
    { name = "type", type = "STRING" },
    { name = "content_text", type = "STRING" },
    { name = "flag_type", type = "STRING" },
    { name = "created_at", type = "TIMESTAMP" },
    { name = "updated_at", type = "TIMESTAMP" },
  ]

  grants = {
    node_service_principal = {
      principal  = local.node_service_principal_application_id
      privileges = ["SELECT", "MODIFY"]
    }
  }

  providers = {
    databricks.workspace = databricks.workspace
  }

  depends_on = [databricks_grants.centrum_schema]
}

module "contributor_profiles_table" {
  source = "../../modules/databricks/sql-table"

  catalog_name = module.databricks_catalog.catalog_name
  schema_name  = "centrum"
  name         = "contributor_profiles"
  table_type   = "MANAGED"
  comment      = "Contributors' names and avatars as every page shows them, which the pipelines join to name an experiment's contributors and the enriched views its annotations' authors. The backend's outbox keeps it to Postgres."

  columns = [
    { name = "user_id", type = "STRING", nullable = false },
    { name = "first_name", type = "STRING" },
    { name = "last_name", type = "STRING" },
    { name = "avatar_url", type = "STRING" },
  ]

  grants = {
    node_service_principal = {
      principal  = local.node_service_principal_application_id
      privileges = ["SELECT", "MODIFY"]
    }
  }

  providers = {
    databricks.workspace = databricks.workspace
  }

  depends_on = [databricks_grants.centrum_schema]
}

module "device_registry_table" {
  source = "../../modules/databricks/sql-table"

  catalog_name = module.databricks_catalog.catalog_name
  schema_name  = "centrum"
  name         = "device_registry"
  table_type   = "MANAGED"
  comment      = "The device registry, one row per thing name, which the pipelines join to name an experiment's devices. The backend's outbox keeps it to Postgres."

  columns = [
    { name = "id", type = "STRING", nullable = false },
    { name = "thing_name", type = "STRING", nullable = false },
    { name = "serial_number", type = "STRING" },
    { name = "created_by", type = "STRING" },
    { name = "status", type = "STRING" },
    { name = "device_type", type = "STRING" },
    { name = "registered_at", type = "TIMESTAMP", nullable = false },
  ]

  grants = {
    node_service_principal = {
      principal  = local.node_service_principal_application_id
      privileges = ["SELECT", "MODIFY"]
    }
  }

  providers = {
    databricks.workspace = databricks.workspace
  }

  depends_on = [databricks_grants.centrum_schema]
}

module "experiment_export_metadata_table" {
  source = "../../modules/databricks/sql-table"

  catalog_name = module.databricks_catalog.catalog_name
  schema_name  = "centrum"
  name         = "experiment_export_metadata"
  table_type   = "MANAGED"
  comment      = "Metadata related to experiment data exports"

  columns = [
    { name = "export_id", type = "STRING" },
    { name = "experiment_id", type = "STRING" },
    { name = "table_name", type = "STRING" },
    { name = "format", type = "STRING" },
    { name = "status", type = "STRING" },
    { name = "file_path", type = "STRING" },
    { name = "row_count", type = "INT" },
    { name = "file_size", type = "INT" },
    { name = "created_by", type = "STRING" },
    { name = "created_at", type = "TIMESTAMP" },
    { name = "completed_at", type = "TIMESTAMP" },
  ]

  grants = {
    node_service_principal = {
      principal  = local.node_service_principal_application_id
      privileges = ["SELECT", "MODIFY"]
    }
  }

  providers = {
    databricks.workspace = databricks.workspace
  }

  depends_on = [databricks_grants.centrum_schema]
}

module "experiment_upload_metadata_table" {
  source = "../../modules/databricks/sql-table"

  catalog_name = module.databricks_catalog.catalog_name
  schema_name  = "centrum"
  name         = "experiment_upload_metadata"
  table_type   = "MANAGED"
  comment      = "Completion history for experiment data uploads (CSV, ambyte, …). Mirrors experiment_export_metadata in shape; in-flight runs are tracked via the job-runs API and joined on upload_id."

  columns = [
    { name = "upload_id", type = "STRING" },
    { name = "experiment_id", type = "STRING" },
    { name = "upload_table_id", type = "STRING" },
    { name = "upload_table_name", type = "STRING" },
    { name = "source_kind", type = "STRING" },
    { name = "status", type = "STRING" },
    { name = "file_count", type = "INT" },
    { name = "row_count", type = "INT" },
    { name = "created_by", type = "STRING" },
    { name = "created_at", type = "TIMESTAMP" },
    { name = "completed_at", type = "TIMESTAMP" },
    { name = "error_message", type = "STRING" },
  ]

  grants = {
    node_service_principal = {
      principal  = local.node_service_principal_application_id
      privileges = ["SELECT", "MODIFY"]
    }
  }

  providers = {
    databricks.workspace = databricks.workspace
  }

  depends_on = [databricks_grants.centrum_schema]
}

module "experiment_custom_metadata_table" {
  source = "../../modules/databricks/sql-table"

  catalog_name = module.databricks_catalog.catalog_name
  schema_name  = "centrum"
  name         = "experiment_custom_metadata"
  table_type   = "MANAGED"
  comment      = "User-uploaded custom metadata attached to experiments (1:N). Each record holds an opaque JSON blob as a VARIANT column."

  columns = [
    { name = "metadata_id", type = "STRING", nullable = false },
    { name = "experiment_id", type = "STRING", nullable = false },
    { name = "metadata", type = "VARIANT" },
    { name = "created_by", type = "STRING", nullable = false },
    { name = "created_at", type = "TIMESTAMP", nullable = false },
    { name = "updated_at", type = "TIMESTAMP", nullable = false },
  ]

  # The change feed carries each sheet's edits and deletions to the serving store
  # (apps/data/src/lib/openjii/openjii/serving_store/tables.py, MetadataRows).
  properties = {
    "delta.feature.variantType-preview" = "supported"
    "delta.enableChangeDataFeed"        = "true"
  }

  grants = {
    node_service_principal = {
      principal  = local.node_service_principal_application_id
      privileges = ["SELECT", "MODIFY"]
    }
  }

  providers = {
    databricks.workspace = databricks.workspace
  }

  depends_on = [databricks_grants.centrum_schema]
}

# Plain views over gold: the joins and counts run when someone reads, for the
# experiment they read, so no pipeline recomputes them. The enriched views carry the
# names of the materialized views they replaced. The provider cannot rename a view,
# so a name change here must come with a new address to replace it.
module "enriched_views" {
  source = "../../modules/databricks/sql-table"
  for_each = toset([
    "enriched_experiment_raw_data",
    "enriched_experiment_macro_data",
    "enriched_experiment_uploaded_data",
  ])

  catalog_name = module.databricks_catalog.catalog_name
  schema_name  = "centrum"
  name         = each.key
  table_type   = "VIEW"
  view_definition = templatefile(
    "${path.root}/../../../apps/data/src/views/${each.key}.sql",
    { catalog = module.databricks_catalog.catalog_name },
  )
  warehouse_id = var.backend_databricks_warehouse_id

  providers = {
    databricks.workspace = databricks.workspace
  }

  depends_on = [
    module.experiment_annotations_table,
    module.experiment_custom_metadata_table,
    module.contributor_profiles_table,
  ]
}

# The device and experiment status, computed when someone reads, under the names of
# the pipeline tables they replaced. No flow keeps them, so nothing in centrum merges.
module "status_views" {
  source = "../../modules/databricks/sql-table"
  for_each = toset([
    "device_last_activity",
    "experiment_status",
    "experiment_device_data",
  ])

  catalog_name = module.databricks_catalog.catalog_name
  schema_name  = "centrum"
  name         = each.key
  table_type   = "VIEW"
  view_definition = templatefile(
    "${path.root}/../../../apps/data/src/views/${each.key}.sql",
    { catalog = module.databricks_catalog.catalog_name },
  )
  warehouse_id = var.backend_databricks_warehouse_id

  providers = {
    databricks.workspace = databricks.workspace
  }
}

# Read-time counts under the names the backend reads.
module "serving_views" {
  source = "../../modules/databricks/sql-table"
  for_each = toset([
    "experiment_table_metadata",
    "experiment_device_data",
  ])

  catalog_name = module.databricks_catalog.catalog_name
  schema_name  = "centrum"
  name         = "${each.key}_view"
  table_type   = "VIEW"
  view_definition = templatefile(
    "${path.root}/../../../apps/data/src/views/${each.key}.sql",
    { catalog = module.databricks_catalog.catalog_name },
  )
  warehouse_id = var.backend_databricks_warehouse_id

  providers = {
    databricks.workspace = databricks.workspace
  }

  depends_on = [module.experiment_annotations_table, module.experiment_custom_metadata_table, module.status_views]
}

module "data_export_job" {
  source = "../../modules/databricks/job"

  name        = "Data-Export-Job-DEV"
  description = "Exports experiment table data in multiple formats (CSV, NDJSON, JSON Array, Parquet, Excel) to Unity Catalog volumes"

  max_concurrent_runs           = 5
  use_serverless                = true
  continuous                    = false
  serverless_performance_target = "PERFORMANCE_OPTIMIZED"

  # Enable job queueing
  queue = {
    enabled = true
  }

  run_as = {
    service_principal_name = local.node_service_principal_application_id
  }

  # Environment configuration for serverless compute dependencies
  environments = [
    {
      environment_key = "data_exporting"
      spec = {
        environment_version = "4"
        dependencies = [
          "/Workspace/Shared/.bundle/open-jii/${var.environment}/artifacts/.internal/openjii-0.1.0-py3-none-any.whl",
          # openpyxl backs the pandas Excel writer used for xlsx exports
          "openpyxl==3.1.5"
        ]
      }
    }
  ]

  # Configure task retries
  task_retry_config = {
    retries                   = 1
    min_retry_interval_millis = 30000
    retry_on_timeout          = true
  }

  tasks = [
    {
      key           = "export_data"
      task_type     = "notebook"
      compute_type  = "serverless"
      notebook_path = "/Workspace/Shared/.bundle/open-jii/dev/notebooks/src/tasks/data_export_task"

      parameters = {
        EXPERIMENT_ID = "{{EXPERIMENT_ID}}"
        TABLE_NAME    = "{{TABLE_NAME}}"
        FORMAT        = "{{FORMAT}}"
        USER_ID       = "{{USER_ID}}"
        CATALOG_NAME  = module.databricks_catalog.catalog_name
        ENVIRONMENT   = upper(var.environment)
      }
    }
  ]

  # Configure Slack notifications
  webhook_notifications = {
    on_failure = [
      module.slack_notification_destination.notification_destination_id
    ]
  }

  permissions = [
    {
      principal_application_id = local.node_service_principal_application_id
      permission_level         = "CAN_MANAGE_RUN"
    },
    {
      principal_application_id = local.github_cicd_service_principal_application_id
      permission_level         = "CAN_MANAGE"
    }
  ]

  providers = {
    databricks.workspace = databricks.workspace
  }
}

module "project_transfer_job" {
  source = "../../modules/databricks/job"

  name        = "Project-Transfer-Job-DEV"
  description = "Validates pending project transfer requests, calls the backend webhook for approved transfers, and writes enriched measurement data to the data-imports volume"

  max_concurrent_runs           = 1
  use_serverless                = true
  continuous                    = false
  serverless_performance_target = "PERFORMANCE_OPTIMIZED"

  # Enable job queueing
  queue = {
    enabled = true
  }

  run_as = {
    service_principal_name = local.node_service_principal_application_id
  }

  # Trigger on transfer_requests table changes
  trigger = {
    table_update = {
      table_names                       = ["${module.databricks_catalog.catalog_name}.centrum.openjii_project_transfer_requests"]
      condition                         = "ANY_UPDATED"
      min_time_between_triggers_seconds = 60
    }
  }

  # Environment configuration for enrich library dependency
  environments = [
    {
      environment_key = "project_transfer"
      spec = {
        environment_version = "4"
        dependencies = [
          "/Workspace/Shared/.bundle/open-jii/${var.environment}/artifacts/.internal/enrich-0.1.0-py3-none-any.whl"
        ]
      }
    }
  ]

  # Configure task retries
  task_retry_config = {
    retries                   = 2
    min_retry_interval_millis = 60000
    retry_on_timeout          = true
  }

  tasks = [
    {
      key           = "transfer_project_data"
      task_type     = "notebook"
      compute_type  = "serverless"
      notebook_path = "/Workspace/Shared/.bundle/open-jii/dev/notebooks/src/tasks/project_transfer_task"

      parameters = {
        catalog_name        = module.databricks_catalog.catalog_name
        ENVIRONMENT         = upper(var.environment)
        PHOTOSYNQ_DATA_PATH = "/Volumes/${module.databricks_catalog.catalog_name}/centrum/data-legacy/photosynq_merged"
      }
    }
  ]

  # Configure Slack notifications
  webhook_notifications = {
    on_failure = [
      module.slack_notification_destination.notification_destination_id
    ]
  }

  permissions = [
    {
      principal_application_id = local.node_service_principal_application_id
      permission_level         = "CAN_MANAGE_RUN"
    },
    {
      principal_application_id = local.github_cicd_service_principal_application_id
      permission_level         = "CAN_MANAGE"
    }
  ]

  providers = {
    databricks.workspace = databricks.workspace
  }
}

module "aurora_db" {
  source                 = "../../modules/aurora_db"
  cluster_identifier     = "open-jii-${var.environment}-db-cluster"
  database_name          = "openjii_${var.environment}_db"
  master_username        = "openjii_${var.environment}_admin"
  db_subnet_group_name   = module.vpc.db_subnet_group_name
  vpc_security_group_ids = [module.vpc.aurora_security_group_id]

  environment              = var.environment
  max_capacity             = 1.0  # Conservative max for dev
  min_capacity             = 0    # Minimum cost-effective setting (at 0, auto-pause feature is enabled)
  seconds_until_auto_pause = 1800 # Auto-pause after 30 minutes of inactivity
  backup_retention_period  = 3    # Reduced retention for dev
  skip_final_snapshot      = true # Skip snapshot on deletion in dev
}

# The ClickHouse store the app reads measurement data from, fed by the pipelines
module "serving_store" {
  source = "../../modules/serving-store"

  environment       = var.environment
  subnet_id         = module.vpc.private_subnets[0]
  security_group_id = module.vpc.serving_store_security_group_id
  http_port         = module.vpc.serving_store_port

  instance_type       = "r7g.large"
  data_volume_size_gb = 100
  log_retention_days  = 7

  tags = {
    Environment = var.environment
    Project     = "open-jii"
    ManagedBy   = "terraform"
    Component   = "serving-store"
  }
}

# Where the pipelines' feed sends gold's changes, and the credentials the feed and the reload use
# in one scope: the reload runs as the principal that owns gold, which reads gold's tables directly
# and can already write them, so a scope of its own would narrow nothing. writer-password and
# reloader-password are set with `pnpm secrets:set`, from the store's own secrets.
module "serving_store_secret_scope" {
  source = "../../modules/databricks/secret_scope"

  scope_name = "serving-store-${var.environment}"
  secrets = {
    "url"               = module.serving_store.url
    "writer-username"   = module.serving_store.usernames.writer
    "reloader-username" = module.serving_store.usernames.reloader
  }

  acl_principals  = [local.node_service_principal_application_id]
  acl_permissions = ["READ"]

  providers = {
    databricks.workspace = databricks.workspace
  }
}

# Two write partitions at a time on one worker, so a reload leaves the store's second core to its
# merges and reads, behind a driver that only collects counts. Both are r6id, whose local disk a job
# cluster needs: Databricks refuses a node type without one, such as m7i, unless EBS is attached.
module "serving_store_reload_cluster_policy" {
  source = "../../modules/databricks/cluster-policy"

  name        = "serving-store-reload-cluster-policy-${var.environment}"
  description = "Cluster policy for the serving store reload job with pre-installed libraries"

  definition = jsonencode({
    cluster_type = {
      type  = "fixed"
      value = "job"
    }
    node_type_id = {
      type  = "fixed"
      value = "r6id.large"
    }
    driver_node_type_id = {
      type  = "fixed"
      value = "r6id.large"
    }
    num_workers = {
      type  = "fixed"
      value = 1
    }
    data_security_mode = {
      type  = "fixed"
      value = "SINGLE_USER"
    }
    "aws_attributes.availability" = {
      type  = "fixed"
      value = local.serving_store_reload_aws_attributes.availability
    }
    "aws_attributes.first_on_demand" = {
      type  = "fixed"
      value = local.serving_store_reload_aws_attributes.first_on_demand
    }
    "aws_attributes.zone_id" = {
      type  = "fixed"
      value = local.serving_store_reload_aws_attributes.zone_id
    }
    "aws_attributes.spot_bid_price_percent" = {
      type  = "fixed"
      value = local.serving_store_reload_aws_attributes.spot_bid_price_percent
    }
  })

  permissions = [
    {
      service_principal_name = local.node_service_principal_application_id
      permission_level       = "CAN_USE"
    },
    {
      service_principal_name = local.github_cicd_service_principal_application_id
      permission_level       = "CAN_USE"
    }
  ]

  providers = {
    databricks.workspace = databricks.workspace
  }
}

# Run by an operator, never on a schedule (docs/runbooks/procedures/serving-store-reload.md).
# Classic compute, since only the VPC reaches the store.
module "serving_store_reload_job" {
  source = "../../modules/databricks/job"

  name        = "Serving-Store-Reload-DEV"
  description = "Replaces the serving store's rows for one experiment, or every experiment, with gold's"

  max_concurrent_runs = 1
  use_serverless      = false
  continuous          = false

  run_as = {
    service_principal_name = local.node_service_principal_application_id
  }

  # Whoever started the run reads why it failed before running it again.
  task_retry_config = {
    retries          = 0
    retry_on_timeout = false
  }

  tasks = [
    {
      key           = "reload_serving_store"
      task_type     = "notebook"
      compute_type  = "new_cluster"
      notebook_path = "/Workspace/Shared/.bundle/open-jii/dev/notebooks/src/tasks/serving_store_reload_task"

      node_type_id        = "r6id.large"
      driver_node_type_id = "r6id.large"
      num_workers         = 1
      data_security_mode  = "SINGLE_USER"
      single_user_name    = local.node_service_principal_application_id
      policy_id           = module.serving_store_reload_cluster_policy.policy_id
      aws_attributes      = local.serving_store_reload_aws_attributes
      libraries           = local.pipeline_wheels

      parameters = {
        "CATALOG_NAME"   = module.databricks_catalog.catalog_name
        "CENTRAL_SCHEMA" = "centrum"
        "ENVIRONMENT"    = var.environment
        # Given per run: an experiment's id or all, and one store table or all.
        "EXPERIMENT_ID" = ""
        "TABLE"         = "all"
        # True only when the rows gold no longer holds should leave the store, as for a deleted experiment.
        "ALLOW_REMOVAL" = "false"
      }
    }
  ]

  webhook_notifications = {
    on_failure = [
      module.slack_notification_destination.notification_destination_id
    ]
  }

  permissions = [
    {
      principal_application_id = local.node_service_principal_application_id
      permission_level         = "CAN_MANAGE_RUN"
    },
    {
      principal_application_id = local.github_cicd_service_principal_application_id
      permission_level         = "CAN_MANAGE"
    }
  ]

  providers = {
    databricks.workspace = databricks.workspace
  }

  depends_on = [module.serving_store_secret_scope]
}

module "secrets_rotation_trigger" {
  source = "../../modules/secrets-manager-rotation/secrets-rotation-trigger"

  ecs_cluster_name = module.backend_ecs.ecs_cluster_name
  ecs_service_name = module.backend_ecs.ecs_service_name
  region           = var.aws_region
  secret_arn       = module.aurora_db.master_user_secret_arn
}

module "cloud_trail" {
  source = "../../modules/cloudtrail"

  project_name = "open-jii"
  environment  = var.environment
  region       = var.aws_region

}

module "play_review_sign_in" {
  source = "../../modules/play-review-sign-in"

  enabled        = true
  environment    = var.environment
  log_group_name = module.backend_ecs.cloudwatch_log_group_name

  tags = {
    Environment = var.environment
    Project     = "open-jii"
    ManagedBy   = "terraform"
    Component   = "backend"
  }
}

# Authentication secrets
module "auth_secrets" {
  source = "../../modules/secrets-manager/container"

  name        = "openjii-auth-secrets-${var.environment}"
  description = "Authentication and OAuth secrets for the openJII services"

  replica_regions = ["eu-west-1"]

  tags = {
    Environment = var.environment
    Project     = "open-jii"
    ManagedBy   = "terraform"
    Component   = "backend"
    SecretType  = "authentication"
  }
}

# The backend's Databricks credential and the webhook key it shares with the pipelines, set with
# `pnpm secrets:set`. The ids beside them are plain settings on the backend task.
module "databricks_secrets" {
  source = "../../modules/secrets-manager/container"

  name        = "openjii-databricks-secrets-${var.environment}"
  description = "Databricks connection secrets for the openJII services"

  replica_regions = ["eu-west-1"]

  tags = {
    Environment = var.environment
    Project     = "open-jii"
    ManagedBy   = "terraform"
    Component   = "backend"
    SecretType  = "databricks"
  }
}

# Contentful secrets
module "contentful_secrets" {
  source = "../../modules/secrets-manager/container"

  name        = "openjii-contentful-secrets-${var.environment}"
  description = "Contentful API secrets for the openJII services"

  replica_regions = ["eu-west-1"]

  tags = {
    Environment = var.environment
    Project     = "open-jii"
    ManagedBy   = "terraform"
    Component   = "web"
    SecretType  = "contentful"
  }
}

# Mailchimp secrets
module "mailchimp_secrets" {
  source = "../../modules/secrets-manager/container"

  name        = "openjii-mailchimp-secrets-${var.environment}"
  description = "Mailchimp API secrets for the openJII backend service"

  replica_regions = ["eu-west-1"]

  tags = {
    Environment = var.environment
    Project     = "open-jii"
    ManagedBy   = "terraform"
    Component   = "backend"
    SecretType  = "mailchimp"
  }
}

# SES Email Service for transactional emails
module "ses" {
  source = "../../modules/ses"

  region          = var.aws_region
  domain_name     = var.domain_name
  subdomain       = "mail"
  environment     = var.environment
  route53_zone_id = module.route53.route53_zone_id

  allowed_from_addresses = [
    "auth@mail.${var.environment}.${var.domain_name}",
    "notifications@mail.${var.environment}.${var.domain_name}",
  ]

  create_smtp_user            = true
  enable_event_publishing     = true
  enable_dmarc_reports        = true
  dmarc_report_retention_days = 90

  tags = {
    Environment = var.environment
    Project     = "open-jii"
    ManagedBy   = "terraform"
    Component   = "email"
  }

}

# The SMTP address with the access key in it, set with `pnpm secrets:ses-smtp`.
module "ses_secrets" {
  source = "../../modules/secrets-manager/container"

  name        = "openjii-ses-secrets-${var.environment}"
  description = "SES SMTP credentials for transactional email sending"

  tags = {
    Environment = var.environment
    Project     = "open-jii"
    ManagedBy   = "terraform"
    Component   = "email"
    SecretType  = "ses"
  }
}

# WAF for OpenNext Web Application
module "opennext_waf" {
  source = "../../modules/waf"

  count_generic_rfi_query_and_body = true
  allow_agents                     = true

  service_name       = "opennext"
  environment        = var.environment
  rate_limit         = 500
  rate_limit_action  = "count"
  log_retention_days = 365
  enable_bot_control = true

  managed_rules_excluded_paths = ["/ingest"]
  allow_page_regeneration      = true

  tags = {
    Environment = var.environment
    Project     = "open-jii"
    ManagedBy   = "terraform"
    Component   = "frontend"
  }
}

# OpenNext Next.js Application Infrastructure
module "opennext" {
  source = "../../modules/opennext"

  project_name = "open-jii"
  environment  = var.environment
  region       = var.aws_region

  # Domain configuration - now uncommented and connected
  domain_name     = module.route53.environment_domain
  certificate_arn = module.route53.cloudfront_certificate_arns["web"]
  hosted_zone_id  = module.route53.route53_zone_id

  function_url_authorization_type = "AWS_IAM"

  # WAF integration
  waf_acl_id = module.opennext_waf.cloudfront_web_acl_arn

  # Logging configuration
  enable_logging = true
  log_bucket     = module.logs_bucket.bucket_id

  # Secrets Manager integration
  contentful_secret_arn = module.contentful_secrets.secret_arn

  server_environment_variables = {
    NODE_ENV = "production"
  }

  # Performance configuration
  enable_lambda_warming = true
  price_class           = "PriceClass_200" # Adds edges in Africa, the Middle East and Asia, where many of our users are

  # Monitoring configuration
  enable_cloudwatch_logs = true
  log_retention_days     = 14
  enable_xray_tracing    = false

  # Resource configuration
  server_memory_size     = 1024
  image_memory_size      = 1536
  revalidate_memory_size = 512
  warmer_memory_size     = 512

  # DynamoDB configuration
  dynamodb_billing_mode         = "PAY_PER_REQUEST"
  enable_point_in_time_recovery = true

  # SQS configuration
  enable_dlq        = true
  max_receive_count = 5

  tags = {
    Project     = "open-jii"
    Environment = var.environment
    Component   = "nextjs-app"
    ManagedBy   = "terraform"
  }
}

module "migration_runner_ecr" {
  source = "../../modules/ecr"

  aws_region  = var.aws_region
  environment = var.environment

  repository_name               = "db-migration-runner-ecr"
  service_name                  = "db-migration-runner"
  enable_vulnerability_scanning = true
  encryption_type               = "KMS"
  image_tag_mutability          = "IMMUTABLE"

  ci_cd_role_arn = data.aws_iam_role.github_actions_deploy.arn

  tags = {
    Environment = var.environment
    Project     = "open-jii"
    ManagedBy   = "terraform"
    Component   = "database-migrations"
  }
}

# The web app's OpenNext build, packed as an image so it stays private. Only CI reads and writes it.
module "web_ecr" {
  source = "../../modules/ecr"

  aws_region  = var.aws_region
  environment = var.environment

  repository_name               = "open-jii-web"
  service_name                  = "web"
  enable_vulnerability_scanning = true
  encryption_type               = "KMS"
  image_tag_mutability          = "IMMUTABLE"
  create_repository_policy      = false

  tags = {
    Environment = var.environment
    Project     = "open-jii"
    ManagedBy   = "terraform"
    Component   = "web"
  }
}

module "ecr_replication" {
  source = "../../modules/ecr-replication"

  dr_region = "eu-west-1"
  repository_names = [
    module.backend_ecr.repository_name,
    module.migration_runner_ecr.repository_name,
  ]
}

module "migration_runner_ecs" {
  source = "../../modules/ecs"

  region      = var.aws_region
  environment = var.environment

  create_ecs_service = false
  service_name       = "db-migration-runner"

  repository_url = module.migration_runner_ecr.repository_url
  repository_arn = module.migration_runner_ecr.repository_arn

  security_groups = [module.vpc.migration_task_security_group_id]
  subnets         = module.vpc.private_subnets
  vpc_id          = module.vpc.vpc_id

  desired_count      = 1
  cpu                = 256
  memory             = 512
  use_spot_instances = false
  enable_autoscaling = false

  enable_container_healthcheck = false
  enable_circuit_breaker       = true

  log_group_name     = "/aws/ecs/db-migration-runner-${var.environment}"
  log_retention_days = 30

  # Secrets configuration
  secrets = [
    {
      name      = "DB_CREDENTIALS"
      valueFrom = module.aurora_db.master_user_secret_arn
    },
    {
      name      = "CLICKHOUSE_CREDENTIALS"
      valueFrom = module.serving_store.credentials_secret_arns["admin"]
    },
  ]

  # Environment variables for the migration runner
  environment_variables = [
    {
      name  = "DB_HOST"
      value = module.aurora_db.cluster_endpoint
    },
    {
      name  = "DB_NAME"
      value = module.aurora_db.database_name
    },
    {
      name  = "DB_PORT"
      value = module.aurora_db.cluster_port
    },
    {
      name  = "CLICKHOUSE_URL"
      value = module.serving_store.url
    },
    {
      name  = "LOG_LEVEL"
      value = "debug"
    },
  ]

  tags = {
    Environment = var.environment
    Project     = "open-jii"
    ManagedBy   = "terraform"
    Component   = "database-migrations"
  }
}

module "backend_ecr" {
  source = "../../modules/ecr"

  aws_region                    = var.aws_region
  environment                   = var.environment
  repository_name               = "open-jii-backend"
  service_name                  = "backend"
  enable_vulnerability_scanning = true
  encryption_type               = "KMS"
  image_tag_mutability          = "IMMUTABLE"

  ci_cd_role_arn = data.aws_iam_role.github_actions_deploy.arn

  tags = {
    Environment = var.environment
    Project     = "open-jii"
    ManagedBy   = "terraform"
    Component   = "backend"
  }
}

module "backend_alb_private" {
  source = "../../modules/alb"

  service_name    = "backend-private"
  internal        = true
  vpc_id          = module.vpc.vpc_id
  subnet_ids      = module.vpc.private_subnets
  container_port  = var.backend_container_port
  security_groups = [module.vpc.alb_security_group_id]
  environment     = var.environment

  # Every 10 s. A new task takes traffic after its first passing check; three misses take a task out
  # and three passes bring it back, so a slow /health does not flap.
  health_check_path                = "/health"
  health_check_timeout             = 5
  health_check_interval            = 10
  health_check_healthy_threshold   = 3
  health_check_unhealthy_threshold = 3
  health_check_matcher             = "200-299"

  certificate_arn = module.route53.regional_services_certificate_arn

  enable_access_logs = true
  access_logs_bucket = module.logs_bucket.bucket_id

  tags = {
    Environment = var.environment
    Project     = "open-jii"
    ManagedBy   = "terraform"
    Component   = "backend"
  }

  # The logs bucket's policy admits the new prefix before access logging is switched on.
  depends_on = [module.logs_bucket]
}

module "backend_ecs" {
  source = "../../modules/ecs"

  region      = var.aws_region
  environment = var.environment

  # Unlike migration runner, we want a long-running service
  create_ecs_service = true
  service_name       = "backend"

  repository_url = module.backend_ecr.repository_url
  repository_arn = module.backend_ecr.repository_arn

  # Networking configuration
  vpc_id          = module.vpc.vpc_id
  subnets         = module.vpc.private_subnets
  security_groups = [module.vpc.ecs_security_group_id]

  # Container configuration
  container_port = var.backend_container_port

  # Task size
  cpu               = 512  # 0.5 vCPU
  memory            = 1024 # 1 GB
  container_cpu     = 512  # 0.5 vCPU
  container_memory  = 1024 # 1 GB
  ephemeral_storage = 21   # Minimum size (21 GiB)

  # Load balancer integration
  target_group_arn = module.backend_alb_private.target_group_arn

  # Auto-scaling settings
  enable_autoscaling = true
  min_capacity       = 1  # Scale down to 1 task
  max_capacity       = 3  # Scale up to 3 tasks
  cpu_threshold      = 80 # Scale out at 80% CPU usage

  # Mixed capacity strategy for cost optimization and stability
  enable_mixed_capacity = true
  fargate_spot_weight   = 0.8 # 80% of tasks on Spot for dev environment (cost saving)
  fargate_base_count    = 1   # Keep at least 1 task on regular Fargate for stability 
  desired_count         = 1

  # Container health checks
  enable_container_healthcheck = true
  health_check_path            = "/health"

  # Deployment configuration
  enable_circuit_breaker               = true
  enable_circuit_breaker_with_rollback = true

  # Logs configuration
  log_group_name     = "/aws/ecs/backend-service-${var.environment}"
  log_retention_days = 30

  enable_cognito_policy     = true
  cognito_identity_pool_arn = module.cognito.identity_pool_arn

  enable_dependency_health_policy = true
  database_cluster_arn            = module.aurora_db.cluster_arn

  # Secrets configuration
  secrets = concat([
    {
      name      = "AUTH_GITHUB_ID"
      valueFrom = "${module.auth_secrets.secret_arn}:AUTH_GITHUB_ID::"
    },
    {
      name      = "AUTH_GITHUB_SECRET"
      valueFrom = "${module.auth_secrets.secret_arn}:AUTH_GITHUB_SECRET::"
    },
    {
      name      = "AUTH_ORCID_ID"
      valueFrom = "${module.auth_secrets.secret_arn}:AUTH_ORCID_ID::"
    },
    {
      name      = "AUTH_ORCID_SECRET"
      valueFrom = "${module.auth_secrets.secret_arn}:AUTH_ORCID_SECRET::"
    },
    {
      name      = "AUTH_SECRET"
      valueFrom = "${module.auth_secrets.secret_arn}:AUTH_SECRET::"
    },
    {
      name      = "NOTIFICATION_UNSUBSCRIBE_SECRET"
      valueFrom = "${module.auth_secrets.secret_arn}:NOTIFICATION_UNSUBSCRIBE_SECRET::"
    },
    {
      name      = "AUTH_EMAIL_SERVER"
      valueFrom = "${module.ses_secrets.secret_arn}:AUTH_EMAIL_SERVER::"
    },
    {
      name      = "DATABRICKS_CLIENT_SECRET"
      valueFrom = "${module.databricks_secrets.secret_arn}:DATABRICKS_CLIENT_SECRET::"
    },
    {
      name      = "DATABRICKS_WEBHOOK_API_KEY_ID"
      valueFrom = "${module.databricks_secrets.secret_arn}:DATABRICKS_WEBHOOK_API_KEY_ID::"
    },
    {
      name      = "DATABRICKS_WEBHOOK_API_KEY"
      valueFrom = "${module.databricks_secrets.secret_arn}:DATABRICKS_WEBHOOK_API_KEY::"
    },
    {
      name      = "DATABRICKS_WEBHOOK_SECRET"
      valueFrom = "${module.databricks_secrets.secret_arn}:DATABRICKS_WEBHOOK_SECRET::"
    },
    # The store's read-only user, which may read only experiment views and only under its caps.
    {
      name      = "SERVING_STORE_USERNAME"
      valueFrom = "${module.serving_store.credentials_secret_arns["reader"]}:username::"
    },
    {
      name      = "SERVING_STORE_PASSWORD"
      valueFrom = "${module.serving_store.credentials_secret_arns["reader"]}:password::"
    },
    {
      name      = "DB_CREDENTIALS"
      valueFrom = module.aurora_db.master_user_secret_arn
    },
    {
      name      = "EMAIL_SERVER"
      valueFrom = "${module.ses_secrets.secret_arn}:BACKEND_EMAIL_SERVER::"
    },
    {
      name      = "CONTENTFUL_SPACE_ID"
      valueFrom = "${module.contentful_secrets.secret_arn}:CONTENTFUL_SPACE_ID::"
    },
    {
      name      = "CONTENTFUL_ACCESS_TOKEN"
      valueFrom = "${module.contentful_secrets.secret_arn}:CONTENTFUL_ACCESS_TOKEN::"
    },
    {
      name      = "MAILCHIMP_API_KEY"
      valueFrom = "${module.mailchimp_secrets.secret_arn}:MAILCHIMP_API_KEY::"
    },
    {
      name      = "MAILCHIMP_SERVER_PREFIX"
      valueFrom = "${module.mailchimp_secrets.secret_arn}:MAILCHIMP_SERVER_PREFIX::"
    },
    {
      name      = "MAILCHIMP_AUDIENCE_ID"
      valueFrom = "${module.mailchimp_secrets.secret_arn}:MAILCHIMP_AUDIENCE_ID::"
    },
    {
      name      = "MAILCHIMP_COMMUNITY_KIND"
      valueFrom = "${module.mailchimp_secrets.secret_arn}:MAILCHIMP_COMMUNITY_KIND::"
    },
    {
      name      = "MAILCHIMP_COMMUNITY_ID"
      valueFrom = "${module.mailchimp_secrets.secret_arn}:MAILCHIMP_COMMUNITY_ID::"
    },
    {
      name      = "MAILCHIMP_COMMUNITY_NAME"
      valueFrom = "${module.mailchimp_secrets.secret_arn}:MAILCHIMP_COMMUNITY_NAME::"
    },
  ], module.play_review_sign_in.ecs_secrets)

  # Environment variables for the backend service
  environment_variables = [
    {
      name  = "AUTH_EMAIL_FROM"
      value = "auth@mail.${var.environment}.${var.domain_name}"
    },
    {
      name  = "DATABRICKS_CLIENT_ID"
      value = local.node_service_principal_application_id
    },
    {
      name  = "DATABRICKS_HOST"
      value = var.databricks_host
    },
    # Older backend images read the job ids, so a rollback still boots on this task definition.
    {
      name  = "DATABRICKS_DATA_UPLOAD_JOB_ID"
      value = module.data_upload_job.job_id
    },
    {
      name  = "DATABRICKS_DATA_EXPORT_JOB_ID"
      value = module.data_export_job.job_id
    },
    {
      name  = "DATABRICKS_DATA_UPLOAD_JOB_NAME"
      value = "Data-Upload-Job-DEV"
    },
    {
      name  = "DATABRICKS_DATA_EXPORT_JOB_NAME"
      value = "Data-Export-Job-DEV"
    },
    {
      name  = "DATABRICKS_WAREHOUSE_ID"
      value = var.backend_databricks_warehouse_id
    },
    {
      name  = "EMAIL_FROM"
      value = "notifications@mail.${var.environment}.${var.domain_name}"
    },
    {
      name  = "DATABRICKS_CATALOG_NAME"
      value = module.databricks_catalog.catalog_name
    },
    {
      name  = "DATABRICKS_CENTRUM_SCHEMA_NAME"
      value = "centrum"
    },
    {
      name  = "DATABRICKS_METRICS_SCHEMA_NAME"
      value = "metrics"
    },
    {
      name  = "DATABRICKS_RAW_DATA_TABLE_NAME"
      value = "enriched_experiment_raw_data"
    },
    {
      name  = "DATABRICKS_DEVICE_DATA_TABLE_NAME"
      value = "experiment_device_data_view"
    },
    {
      name  = "DATABRICKS_MACRO_DATA_TABLE_NAME"
      value = "enriched_experiment_macro_data"
    },
    {
      name  = "DATABRICKS_UPLOADED_DATA_TABLE_NAME"
      value = "enriched_experiment_uploaded_data"
    },
    {
      name  = "SERVING_STORE_URL"
      value = module.serving_store.url
    },
    {
      name  = "DB_HOST"
      value = module.aurora_db.cluster_endpoint
    },
    {
      name  = "DB_NAME"
      value = module.aurora_db.database_name
    },
    {
      name  = "DB_PORT"
      value = module.aurora_db.cluster_port
    },
    {
      name  = "LOG_LEVEL"
      value = "debug"
    },
    {
      name  = "CORS_ENABLED"
      value = "true"
    },
    {
      name  = "CORS_ORIGINS"
      value = "https://${module.route53.environment_domain}"
    },
    {
      name  = "COOKIE_DOMAIN"
      value = ".${var.environment}.${var.domain_name}"
    },
    {
      name  = "ENVIRONMENT_PREFIX"
      value = var.environment
    },
    {
      name  = "AGENT_WRITES_ENABLED"
      value = "true"
    },
    {
      name  = "DB_CLUSTER_IDENTIFIER"
      value = "open-jii-${var.environment}-db-cluster"
    },
    {
      name  = "AWS_LOCATION_PLACE_INDEX_NAME"
      value = module.location_service.place_index_name
    },
    {
      name  = "AWS_REGION"
      value = var.aws_region
    },
    {
      name  = "AWS_COGNITO_IDENTITY_POOL_ID"
      value = module.cognito.identity_pool_id
    },
    {
      name  = "AWS_COGNITO_DEVELOPER_PROVIDER_NAME"
      value = module.cognito.developer_provider_name
    },
    {
      name  = "AWS_IOT_POLICY_NAMES"
      value = join(",", module.iot_core.iot_policy_names)
    },
    {
      name  = "AWS_IOT_JOBS_POLICY_NAME"
      value = module.iot_core.jobs_policy_name
    },
    {
      # A family left unset renders the Firmware tab as "JII does not publish
      # firmware for this device family yet" rather than an error.
      #
      # GITHUB_TOKEN is deliberately NOT set: these repositories are public, so
      # reads work anonymously, but that shares a 60-requests-per-hour budget
      # across this account's egress IP. Add the token to the app secret and
      # wire it here if the Firmware tab ever gets heavy use.
      name  = "FIRMWARE_REPO_AMBYTE"
      value = "Jan-IngenHousz-Institute/ambyte-iot"
    },
    {
      name  = "FIRMWARE_REPO_AMBIT"
      value = "Jan-IngenHousz-Institute/ambit"
    },
    {
      name  = "FIRMWARE_REPO_MINIPAR"
      value = "Jan-IngenHousz-Institute/miniPar"
    },
    {
      name  = "AWS_IOT_DEVICE_THING_TYPE_NAME"
      value = module.iot_core.device_thing_type_name
    },
    {
      name  = "AWS_IOT_DEVICE_THING_GROUP_NAME"
      value = module.iot_core.device_thing_group_name
    },
    {
      name  = "EMAIL_BASE_URL"
      value = "https://${module.route53.environment_domain}"
    },
    {
      name  = "POSTHOG_KEY"
      value = var.posthog_key
    },
    {
      name  = "POSTHOG_HOST"
      value = var.posthog_host
    },
    {
      name  = "NEXT_PUBLIC_BASE_URL"
      value = "https://${module.route53.environment_domain}"
    },
    {
      name  = "NEXT_PUBLIC_API_URL"
      value = "https://${module.route53.api_domain}"
    },
    {
      name  = "AWS_LAMBDA_MACRO_SANDBOX_PYTHON_FUNCTION_NAME"
      value = module.macro_sandbox.function_names["python"]
    },
    {
      name  = "AWS_LAMBDA_MACRO_SANDBOX_JAVASCRIPT_FUNCTION_NAME"
      value = module.macro_sandbox.function_names["js"]
    },
    {
      name  = "AWS_LAMBDA_MACRO_SANDBOX_R_FUNCTION_NAME"
      value = module.macro_sandbox.function_names["r"]
    },
    {
      name  = "AWS_LAMBDA_CALIBRATION_SANDBOX_FUNCTION_NAME"
      value = module.calibration_sandbox.function_name
    },
    {
      name  = "AWS_IOT_ARCHIVE_BUCKET_NAME"
      value = module.iot_raw_archive_s3.bucket_id
    },
    {
      name  = "AWS_IOT_LARGE_PAYLOAD_BUCKET_NAME"
      value = module.large_iot_s3.bucket_id
    },
    {
      name  = "AWS_DATA_EXPORTS_BUCKET_NAME"
      value = module.data_exports_s3.bucket_id
    },
    {
      name  = "AWS_IMAGES_BUCKET_NAME"
      value = module.images_s3.bucket_id
    },
    {
      name  = "IMAGES_BASE_URL"
      value = "https://${module.route53.cloudfront_domains["images"]}"
    },
    {
      name  = "AWS_IMAGES_CLOUDFRONT_DISTRIBUTION_ID"
      value = module.images_cloudfront.distribution_id
    },
    {
      # Dev only: each backend start stores, loads and deletes a test image, and logs the result.
      name  = "IMAGES_SELF_CHECK_ENABLED"
      value = "true"
    }
  ]

  # Additional IAM policies for the task role
  additional_task_role_policy_arns = [
    module.location_service.iam_policy_arn,
    module.macro_sandbox.invoke_policy_arn,
    module.calibration_sandbox.invoke_policy_arn,
    module.iot_core.backend_s3_presign_policy_arn,
    module.data_exports.backend_read_policy_arn,
    module.image_store_access.backend_write_policy_arn,
  ]

  tags = {
    Environment = var.environment
    Project     = "open-jii"
    ManagedBy   = "terraform"
    Component   = "backend"
  }
}

# The auth server logs each code email the email server did not take. Catalog entry 147; the status
# page's Platform row reads the same count.
resource "aws_cloudwatch_log_metric_filter" "sign_in_emails_failed" {
  name           = "sign-in-emails-failed-${var.environment}"
  log_group_name = module.backend_ecs.cloudwatch_log_group_name
  pattern        = "\"Sign-in code email failed\""

  metric_transformation {
    name          = "SignInEmailsFailed"
    namespace     = "OpenJII/Backend"
    value         = "1"
    default_value = "0"
    unit          = "Count"
  }
}

# The backend writes one "MCP call" line for every tool call or address read an external agent
# makes. Catalog entry 153's rule divides the failed ones by all of them over an hour.
resource "aws_cloudwatch_log_metric_filter" "mcp_calls" {
  name           = "mcp-calls-${var.environment}"
  log_group_name = module.backend_ecs.cloudwatch_log_group_name
  pattern        = "{ $.msg = \"MCP call\" }"

  metric_transformation {
    name          = "McpCalls"
    namespace     = "OpenJII/Backend"
    value         = "1"
    default_value = "0"
    unit          = "Count"
  }
}

resource "aws_cloudwatch_log_metric_filter" "mcp_calls_failed" {
  name           = "mcp-calls-failed-${var.environment}"
  log_group_name = module.backend_ecs.cloudwatch_log_group_name
  pattern        = "{ ($.msg = \"MCP call\") && ($.outcome = \"failed\") }"

  metric_transformation {
    name          = "McpCallsFailed"
    namespace     = "OpenJII/Backend"
    value         = "1"
    default_value = "0"
    unit          = "Count"
  }
}

# The backend's HMAC guard logs each rejected pipeline call once, with its reason. The alert counts
# the calls that carried a key id, since anyone can send one without, and reads 0 between
# rejections while the backend logs anything else. A count with a dimension cannot default to 0,
# so the per-reason one is separate.
resource "aws_cloudwatch_log_metric_filter" "pipeline_calls_rejected" {
  name           = "pipeline-calls-rejected-${var.environment}"
  log_group_name = module.backend_ecs.cloudwatch_log_group_name
  pattern        = "{ ($.errorCode = \"HMAC_AUTHENTICATION_FAILED\") && ($.reason != \"missing-key-id\") }"

  metric_transformation {
    name          = "PipelineCallsRejected"
    namespace     = "OpenJII/Backend"
    value         = "1"
    default_value = "0"
    unit          = "Count"
  }
}

resource "aws_cloudwatch_log_metric_filter" "pipeline_call_rejections_by_reason" {
  name           = "pipeline-call-rejections-by-reason-${var.environment}"
  log_group_name = module.backend_ecs.cloudwatch_log_group_name
  pattern        = "{ ($.errorCode = \"HMAC_AUTHENTICATION_FAILED\") && ($.reason = \"*\") }"

  metric_transformation {
    name      = "PipelineCallRejectionsByReason"
    namespace = "OpenJII/Backend"
    value     = "1"
    unit      = "Count"
    dimensions = {
      Reason = "$.reason"
    }
  }
}

module "backend_waf" {
  source = "../../modules/waf"

  count_generic_rfi_query_and_body = true
  allow_agents                     = true

  service_name       = "backend"
  environment        = var.environment
  rate_limit         = 500
  rate_limit_action  = "count"
  log_retention_days = 365
  # A live experiment page repeats its table listing, rows, columns and change stream reads; it
  # sends its rows by POST to data/query.
  read_rate_limit = {
    limit      = 2500
    path_regex = "^/api/v1/experiments/[0-9a-fA-F-]{36}/(?:tables(?:/changes)?|data(?:/columns|/distinct|/query)?)$"
  }
  enable_mcp_rate_limit = true
  mcp_rate_limit        = 60
  mcp_ip_rate_limit     = 600
  # Mcp-Name carries the address a resource read asks for, which WAF would otherwise log and sample.
  protected_request_headers = ["authorization", "mcp-name"]
  enable_bot_control        = true

  large_body_bypass_routes = [
    {
      search_string         = "/upload"
      positional_constraint = "ENDS_WITH"
      method                = "POST"
    },
    {
      search_string         = "/api/v1/macros"
      positional_constraint = "STARTS_WITH"
      method                = "POST"
    }
  ]

  tags = {
    Environment = var.environment
    Project     = "open-jii"
    ManagedBy   = "terraform"
    Component   = "backend"
  }
}

# CloudFront distribution in front of the backend API
module "backend_cloudfront" {
  source = "../../modules/backend-cloudfront"

  service_name = "backend"
  environment  = var.environment

  alb_domain_name = module.backend_alb_private.alb_dns_name
  vpc_origin_id   = module.backend_alb_private.vpc_origin_id

  # CloudFront settings
  price_class = "PriceClass_200" # Adds edges in Africa, the Middle East and Asia, where many of our users are
  default_ttl = 0                # API shouldn't cache by default
  max_ttl     = 0                # API shouldn't cache by default
  enable_mcp  = true

  # Security settings
  certificate_arn = module.route53.cloudfront_certificate_arns["api"] # Use the us-east-1 certificate for 'api'
  custom_domain   = module.route53.api_domain
  waf_acl_id      = module.backend_waf.cloudfront_web_acl_arn

  # Logging settings
  enable_logging = true
  log_bucket     = module.logs_bucket.bucket_id

  tags = {
    Environment = var.environment
    Project     = "open-jii"
    ManagedBy   = "terraform"
    Component   = "backend"
  }
}

# WAF for Documentation Site
module "docs_waf" {
  source = "../../modules/waf"

  service_name       = "docs"
  environment        = var.environment
  rate_limit         = 500
  rate_limit_action  = "count"
  log_retention_days = 365

  tags = {
    Environment = var.environment
    Project     = "open-jii"
    ManagedBy   = "Terraform"
    Component   = "documentation-waf"
  }
}

# CloudFront distribution for documentation site
module "docs_cloudfront" {
  source          = "../../modules/cloudfront"
  aws_region      = var.aws_region
  bucket_name     = module.docusaurus_s3.bucket_name
  certificate_arn = module.route53.cloudfront_certificate_arns["docs"]
  custom_domain   = module.route53.docs_domain
  waf_acl_id      = module.docs_waf.cloudfront_web_acl_arn

  # Fumadocs static export: legacy 301 redirects + clean-URL rewrite + real 404.
  enable_redirect_function  = true
  enable_spa_error_response = false
  redirect_map              = jsondecode(file("${path.module}/../../../apps/docs/redirects.json"))

  # TODO: Add tags, logging configuration
}

# WAF for the public status page
module "status_waf" {
  source = "../../modules/waf"

  service_name = "status"
  environment  = var.environment
  # Every visitor polls the page each minute, and a campus NAT shares one IP.
  rate_limit         = 2000
  rate_limit_action  = "count"
  log_retention_days = 365

  tags = {
    Environment = var.environment
    Project     = "open-jii"
    ManagedBy   = "Terraform"
    Component   = "status-waf"
  }
}

# CloudFront distribution for the public status page
module "status_cloudfront" {
  source          = "../../modules/cloudfront"
  aws_region      = var.aws_region
  bucket_name     = module.status_public_s3.bucket_name
  certificate_arn = module.route53.cloudfront_certificate_arns["status"]
  custom_domain   = module.route53.status_domain
  waf_acl_id      = module.status_waf.cloudfront_web_acl_arn

  # Static export: clean-URL rewrite + real 404, no legacy redirects.
  enable_redirect_function  = true
  enable_spa_error_response = false
  redirect_map              = {}

  # The page polls its data file every minute, often over a phone's data plan.
  compress = true
}

# WAF for uploaded images. Every public CDN here has one on purpose; this one only serves files,
# so the managed rules see little. The rate limit is sized for pages that load dozens of images,
# shared by everyone behind one address.
module "images_waf" {
  source = "../../modules/waf"

  service_name       = "images"
  environment        = var.environment
  rate_limit         = 2000
  rate_limit_action  = "count"
  log_retention_days = 365

  tags = {
    Environment = var.environment
    Project     = "open-jii"
    ManagedBy   = "Terraform"
    Component   = "images-waf"
  }
}

# CloudFront distribution for uploaded images
module "images_cloudfront" {
  source          = "../../modules/cloudfront"
  aws_region      = var.aws_region
  bucket_name     = module.images_s3.bucket_name
  certificate_arn = module.route53.cloudfront_certificate_arns["images"]
  custom_domain   = module.route53.cloudfront_domains["images"]
  waf_acl_id      = module.images_waf.cloudfront_web_acl_arn

  # Files only: no index page, and a missing image must not answer 200.
  default_root_object       = ""
  enable_spa_error_response = false
}

module "image_store_access" {
  source = "../../modules/image-store-access"

  environment      = var.environment
  bucket_arn       = module.images_s3.bucket_arn
  distribution_arn = module.images_cloudfront.cloudfront_distribution_arn
}

# Route53 configuration for openJII services
module "route53" {
  source = "../../modules/route53"

  domain_name            = var.domain_name
  environment            = var.environment
  use_environment_prefix = true # Creates dev.domain_name hosted zone

  # Input for CloudFront domains that need us-east-1 certificates
  cloudfront_domain_configs = {
    "api"    = "api.${var.environment}.${var.domain_name}"    # For the backend API
    "docs"   = "docs.${var.environment}.${var.domain_name}"   # For the Docusaurus static site
    "images" = "images.${var.environment}.${var.domain_name}" # For uploaded images
    "status" = "status.${var.environment}.${var.domain_name}" # For the public status page
    "web"    = "${var.environment}.${var.domain_name}"        # For the OpenNext frontend
  }

  cloudfront_records = {
    # Root Domain Record
    "" = {
      domain_name    = module.opennext.cloudfront_domain_name
      hosted_zone_id = module.opennext.cloudfront_hosted_zone_id
    },
    # Documentation Site Record
    "docs" = {
      domain_name    = module.docs_cloudfront.cloudfront_distribution_domain_name
      hosted_zone_id = module.docs_cloudfront.cloudfront_hosted_zone_id
    },
    # Uploaded Images Record
    "images" = {
      domain_name    = module.images_cloudfront.cloudfront_distribution_domain_name
      hosted_zone_id = module.images_cloudfront.cloudfront_hosted_zone_id
    },
    # Public Status Page Record
    "status" = {
      domain_name    = module.status_cloudfront.cloudfront_distribution_domain_name
      hosted_zone_id = module.status_cloudfront.cloudfront_hosted_zone_id
    },
    # Backend API Record
    "api" = {
      domain_name    = module.backend_cloudfront.cloudfront_distribution_domain_name
      hosted_zone_id = module.backend_cloudfront.cloudfront_hosted_zone_id
    }
  }

  enable_health_check = true

  tags = {
    Environment = var.environment
    ManagedBy   = "Terraform"
  }
}

# AWS Location Service for search and geocoding
module "location_service" {
  source = "../../modules/location-service"

  place_index_name = "open-jii-${var.environment}-places-index"
  data_source      = "Esri"
  description      = "Place Index for openJII search and geocoding operations"
  intended_use     = "SingleUse"
  iam_policy_name  = "OpenJII-${var.environment}-LocationServicePolicy"

  tags = {
    Environment = var.environment
    Project     = "open-jii"
    ManagedBy   = "terraform"
    Component   = "location-service"
  }
}

# OpenNext Infrastructure Outputs
module "ssm_opennext_outputs" {
  source = "../../modules/ssm-parameter"

  parameters = {
    assets_bucket = {
      name        = "/opennext/${var.environment}/assets-bucket"
      value       = module.opennext.assets_bucket_name
      description = "S3 bucket name for OpenNext static assets"
      type        = "String"
    }
    cache_bucket = {
      name        = "/opennext/${var.environment}/cache-bucket"
      value       = module.opennext.cache_bucket_name
      description = "S3 bucket name for OpenNext cache"
      type        = "String"
    }
    # Frontend Lambdas Outputs
    server_function = {
      name        = "/opennext/${var.environment}/server-function"
      value       = module.opennext.server_function_name
      description = "Lambda function name for OpenNext server"
      type        = "String"
    }
    image_function = {
      name        = "/opennext/${var.environment}/image-function"
      value       = module.opennext.image_function_name
      description = "Lambda function name for OpenNext image optimization"
      type        = "String"
    }
    revalidation_function = {
      name        = "/opennext/${var.environment}/revalidation-function"
      value       = module.opennext.revalidation_function_name
      description = "Lambda function name for OpenNext revalidation"
      type        = "String"
    }
    warmer_function = {
      name        = "/opennext/${var.environment}/warmer-function"
      value       = module.opennext.warmer_function_name
      description = "Lambda function name for OpenNext warmer"
      type        = "String"
    }
    cloudfront_distribution_id = {
      name        = "/opennext/${var.environment}/cloudfront-distribution-id"
      value       = module.opennext.cloudfront_distribution_id
      description = "CloudFront distribution ID for OpenNext"
      type        = "String"
    }
    # Backend ECS Outputs
    backend_task_definition_family = {
      name        = "/backend/${var.environment}/ecs/task-definition-family"
      value       = module.backend_ecs.ecs_task_definition_family
      description = "ECS task definition family for backend service"
      type        = "String"
      tier        = "Standard"
    }
    backend_task_definition_arn = {
      name        = "/backend/${var.environment}/ecs/task-definition-arn"
      value       = module.backend_ecs.ecs_task_definition_arn
      description = "Full ARN (family + revision) of backend ECS task definition"
      type        = "String"
      tier        = "Standard"
    }
    backend_container_name = {
      name        = "/backend/${var.environment}/ecs/container-name"
      value       = module.backend_ecs.container_name
      description = "Primary container name for backend task definition"
      type        = "String"
      tier        = "Standard"
    }
    dynamodb_table = {
      name        = "/opennext/${var.environment}/dynamodb-table-name"
      value       = module.opennext.dynamodb_table_name
      description = "DynamoDB table name for OpenNext cache/revalidation"
      type        = "String"
    }
    # Database Migration ECS Outputs
    migration_runner_ecr_repository = {
      name        = "/migration/${var.environment}/ecr-repository-name"
      value       = module.migration_runner_ecr.repository_name
      description = "ECR repository name for database migrations Docker images"
      type        = "String"
    }
    migration_runner_ecs_cluster = {
      name        = "/migration/${var.environment}/ecs-cluster-name"
      value       = module.migration_runner_ecs.ecs_cluster_name
      description = "ECS cluster name for running database migrations"
      type        = "String"
    }
    migration_runner_task_definition = {
      name        = "/migration/${var.environment}/task-definition-family"
      value       = module.migration_runner_ecs.ecs_task_definition_family
      description = "Task definition family for database migrations"
      type        = "String"
    }
    migration_runner_container = {
      name        = "/migration/${var.environment}/container-name"
      value       = module.migration_runner_ecs.container_name
      description = "Name of the primary container in the ECS task definition for migrations"
      type        = "String"
    }
    migration_runner_subnets = {
      name        = "/migration/${var.environment}/subnets"
      value       = jsonencode(module.vpc.private_subnets)
      description = "Subnet IDs for the database migration task"
      type        = "String"
    }
    migration_runner_security_group = {
      name        = "/migration/${var.environment}/security-group-id"
      value       = module.vpc.migration_task_security_group_id
      description = "Security group ID for the database migration task"
      type        = "String"
    }
    # Docusaurus Site Outputs
    docs_bucket = {
      name        = "/docs/${var.environment}/docs-bucket"
      value       = module.docusaurus_s3.bucket_name
      description = "S3 bucket name for Docusaurus static assets"
      type        = "String"
    }
    docs_cloudfront_distribution_id = {
      name        = "/docs/${var.environment}/cloudfront-distribution-id"
      value       = module.docs_cloudfront.distribution_id
      description = "CloudFront distribution ID for documentation site"
      type        = "String"
    }
    # Public Status Page Outputs
    status_bucket = {
      name        = "/status/${var.environment}/status-bucket"
      value       = module.status_public_s3.bucket_name
      description = "S3 bucket name for the public status page assets"
      type        = "String"
    }
    status_cloudfront_distribution_id = {
      name        = "/status/${var.environment}/cloudfront-distribution-id"
      value       = module.status_cloudfront.distribution_id
      description = "CloudFront distribution ID for the public status page"
      type        = "String"
    }
  }
  tags = {
    Environment = var.environment
    Project     = "open-jii"
    ManagedBy   = "terraform"
    Component   = "ssm-parameters"
  }
}

module "managed_grafana_workspace" {
  source      = "../../modules/grafana/workspace"
  environment = var.environment
}

module "grafana_dashboard" {
  source = "../../modules/grafana/dashboard"

  aws_region  = var.aws_region
  environment = var.environment

  # Required attributes
  server_function_name           = module.opennext.server_function_name
  ecs_service_name               = module.backend_ecs.ecs_service_name
  cloudfront_distribution_id     = module.opennext.cloudfront_distribution_id
  target_group_arn               = module.backend_alb_private.target_group_arn
  load_balancer_arn              = module.backend_alb_private.alb_arn
  ecs_cluster_name               = module.backend_ecs.ecs_cluster_name
  slack_webhook_url              = local.slack_webhooks.grafana
  posthog_project_id             = "80726"
  kinesis_shard_count            = module.kinesis.shard_count
  kinesis_retention_hours        = module.kinesis.retention_period_hours
  payload_samples_log_group_name = module.iot_core.payload_samples_log_group_name
  storage_buckets = {
    "Raw payload archive"  = module.iot_raw_archive_s3.bucket_id
    "Large payloads"       = module.large_iot_s3.bucket_id
    "Databricks workspace" = "open-jii-databricks-root-bucket-${var.environment}"
  }
  posthog_grafana_api_key    = var.posthog_grafana_api_key
  serving_store_feed_enabled = local.serving_store_feed
  pipeline_quiet_hours       = local.pipeline_quiet_hours
  heartbeat_quiet_hours      = local.heartbeat_quiet_hours

  # Passed in rather than interpolated: a rule watching a misspelled function is NoData
  # forever, which is either permanently firing or permanently silent.
  metrics_forwarder_function_name  = module.metrics_forwarder.function_name
  cost_publisher_function_name     = module.cost_publisher.function_name
  metrics_publisher_function_name  = module.grafana_metrics_publisher.function_name
  ingest_healthcheck_function_name = local.ingest_healthcheck_publishing ? module.ingest_healthcheck.function_name : ""
  ingest_healthcheck_alerting      = local.ingest_healthcheck_alerting
  status_publisher_function_name   = module.status_publisher.function_name
  revalidation_dlq_name            = module.opennext.sqs_dlq_name
  status_slack_function_name       = local.status_slack_enabled ? module.status_slack[0].function_name : ""
  db_cluster_identifier            = "open-jii-${var.environment}-db-cluster"

  # Measured over 14 days on this stream while dev's consumer ran on a schedule: the median
  # iterator age was 2.8M ms and 600000 would have fired in 315 of 316 hours. Continuous since
  # 23 Sep, it still peaked at 156 minutes in the five days after, so two hours stays.
  ingest_lag_threshold_ms = 7200000

  experiment_latency_threshold_seconds = 120

  # IoT and Kinesis monitoring
  kinesis_stream_name = module.kinesis.kinesis_stream_name
  ecs_log_group_name  = module.backend_ecs.cloudwatch_log_group_name
  iot_log_group_name  = "AWSIotLogsV2" # Default IoT Core log group name

  macro_sandbox_function_names      = module.macro_sandbox.function_names
  calibration_sandbox_function_name = module.calibration_sandbox.function_name

  enable_site_availability_alert = true
  route53_health_check_id        = module.route53.health_check_id

  # No depends_on on the workspace: the provider's url already waits for it, and a module-level
  # dependency defers the account id lookup, which replaces every dashboard that embeds it.
  providers = {
    grafana.amg = grafana.amg
  }
}

module "grafana_metrics_publisher" {
  source = "../../modules/grafana/metrics-publisher"

  aws_region  = var.aws_region
  environment = var.environment

  db_host                    = module.aurora_db.cluster_endpoint
  db_port                    = module.aurora_db.cluster_port
  db_name                    = module.aurora_db.database_name
  aurora_cluster_resource_id = module.aurora_db.cluster_resource_id

  private_subnets                = module.vpc.private_subnets
  metrics_publisher_lambda_sg_id = module.vpc.metrics_publisher_lambda_sg_id
}

module "cost_publisher" {
  source = "../../modules/grafana/cost-publisher"

  environment = var.environment
}

module "ingest_healthcheck" {
  source = "../../modules/monitoring/ingest-healthcheck"

  environment        = var.environment
  publishing_enabled = local.ingest_healthcheck_publishing
}

# The status publisher's own Contentful credentials: the delivery token only, never the preview ones.
module "status_contentful_secrets" {
  source = "../../modules/secrets-manager/container"

  name        = "openjii-status-contentful-${var.environment}"
  description = "Contentful delivery credentials for the status publisher"

  tags = {
    Environment = var.environment
    Project     = "open-jii"
    ManagedBy   = "terraform"
    Component   = "status-publisher"
    SecretType  = "contentful"
  }
}

module "status_publisher" {
  source = "../../modules/monitoring/status-publisher"

  environment = var.environment

  site_bucket_id   = module.status_public_s3.bucket_id
  site_bucket_arn  = module.status_public_s3.bucket_arn
  state_bucket_id  = module.status_state_s3.bucket_id
  state_bucket_arn = module.status_state_s3.bucket_arn

  # The email sign-in confirmation renders on every request and reads Contentful only through
  # shared caches. A cached page regenerates under the probe, the sign-in page reads its terms
  # uncached, and the home page's public metrics go through the SQL warehouse.
  web_url             = "https://${module.route53.environment_domain}/en-US/verify-request?provider=email"
  api_health_url      = "https://${module.route53.api_domain}/health"
  load_balancer_arn   = module.backend_alb_private.alb_arn
  web_distribution_id = module.opennext.cloudfront_distribution_id
  kinesis_stream_name = module.kinesis.kinesis_stream_name

  # An ARN is not a secret, and a sensitive one would hide the role policy's diff.
  contentful_secret_arn = nonsensitive(module.status_contentful_secrets.secret_arn)
  page_url              = "https://${module.route53.status_domain}"

  pipeline_quiet_hours  = local.pipeline_quiet_hours
  heartbeat_quiet_hours = local.heartbeat_quiet_hours
}

# The webhook is the whole secret value, a plain address and not JSON.
module "status_slack_secrets" {
  count  = local.status_slack_enabled ? 1 : 0
  source = "../../modules/secrets-manager/container"

  name        = "openjii-status-slack-${var.environment}"
  description = "Slack incoming webhook for the status channel"

  # A name scheduled for deletion cannot be created again, so turning status_slack_enabled off and
  # on again within the default week would fail.
  recovery_window_in_days = 0

  tags = {
    Environment = var.environment
    Project     = "open-jii"
    ManagedBy   = "terraform"
    Component   = "status-slack"
    SecretType  = "slack-webhook"
  }
}

module "status_slack" {
  count  = local.status_slack_enabled ? 1 : 0
  source = "../../modules/monitoring/status-slack"

  environment      = var.environment
  events_topic_arn = module.status_publisher.events_topic_arn

  # An ARN is not a secret, and a sensitive one would hide the role policy's diff.
  webhook_secret_arn = nonsensitive(module.status_slack_secrets[0].secret_arn)
}

module "heartbeat_metrics_s3" {
  source      = "../../modules/s3"
  bucket_name = "open-jii-heartbeat-${var.environment}"

  enable_versioning = false

  lifecycle_rules = [
    {
      id              = "expire-heartbeat-files"
      status          = "Enabled"
      transitions     = []
      expiration_days = 90
    }
  ]

  tags = {
    Environment = var.environment
    Project     = "open-jii"
    ManagedBy   = "terraform"
    Component   = "monitoring"
  }

  providers = {
    aws    = aws
    aws.dr = aws.dr
  }
}

module "metrics_forwarder" {
  source = "../../modules/monitoring/metrics-forwarder"

  aws_region  = var.aws_region
  environment = var.environment

  heartbeat_bucket_id  = module.heartbeat_metrics_s3.bucket_id
  heartbeat_bucket_arn = module.heartbeat_metrics_s3.bucket_arn
}

module "heartbeat_external_location" {
  source = "../../modules/databricks/external-location"

  external_location_name  = "heartbeat-${var.environment}"
  bucket_name             = module.heartbeat_metrics_s3.bucket_id
  external_location_path  = ""
  storage_credential_name = module.storage_credential.storage_credential_name
  environment             = var.environment
  comment                 = "External location for platform heartbeat metric files"
  isolation_mode          = "ISOLATION_MODE_ISOLATED"

  grants = {
    node_service_principal = {
      principal  = local.node_service_principal_application_id
      privileges = ["READ_FILES", "WRITE_FILES"]
    }
  }

  providers = {
    databricks.workspace = databricks.workspace
  }

  depends_on = [module.storage_credential]
}

module "aws_inspector" {
  source         = "../../modules/inspector"
  resource_types = ["ECR", "LAMBDA", "LAMBDA_CODE"]
}
