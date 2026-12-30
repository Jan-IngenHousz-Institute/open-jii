data "aws_caller_identity" "current" {}

resource "aws_iam_openid_connect_provider" "github" {
  url             = var.oidc_provider_url
  client_id_list  = var.client_id_list
  thumbprint_list = var.thumbprint_list
}

resource "aws_iam_role" "oidc_role" {
  name = var.role_name

  assume_role_policy = jsonencode({
    Version = "2012-10-17",
    Statement = [
      {
        Effect = "Allow",
        Principal = {
          Federated = aws_iam_openid_connect_provider.github.arn
        },
        Action = "sts:AssumeRoleWithWebIdentity",
        Condition = merge(
          {
            "StringEquals" : {
              "token.actions.githubusercontent.com:aud" : "sts.amazonaws.com",
              "token.actions.githubusercontent.com:sub" : [
                for env in var.github_environments : "repo:${var.repository}:environment:${env}"
              ]
            }
          },
          var.allowed_refs == null ? {} : {
            "StringLike" : {
              "token.actions.githubusercontent.com:ref" : var.allowed_refs
            }
          }
        )
      }
    ]
  })
}

locals {
  # ──────────────────────────────────────────────────────────────────────
  # Service-specific permissions for GitHub Actions OIDC role.
  # This role is used by BOTH deploy workflows (CI/CD) and OpenTofu
  # (infrastructure management), so each block covers both use-cases.
  # ──────────────────────────────────────────────────────────────────────
  service_policies = {

    # ── S3: bucket management (Terraform) + object ops (deploy / state) ──
    s3 = {
      actions = [
        # Bucket CRUD (Terraform)
        "s3:CreateBucket",
        "s3:DeleteBucket",
        "s3:ListBucket",
        "s3:ListAllMyBuckets",
        "s3:GetBucketLocation",
        # Bucket configuration (Terraform)
        "s3:GetBucketVersioning",
        "s3:PutBucketVersioning",
        "s3:GetEncryptionConfiguration",
        "s3:PutEncryptionConfiguration",
        "s3:GetBucketPublicAccessBlock",
        "s3:PutBucketPublicAccessBlock",
        "s3:GetBucketPolicy",
        "s3:PutBucketPolicy",
        "s3:DeleteBucketPolicy",
        "s3:GetBucketAcl",
        "s3:PutBucketAcl",
        "s3:GetBucketOwnershipControls",
        "s3:PutBucketOwnershipControls",
        "s3:GetLifecycleConfiguration",
        "s3:PutLifecycleConfiguration",
        "s3:GetBucketCors",
        "s3:PutBucketCors",
        "s3:GetBucketTagging",
        "s3:PutBucketTagging",
        "s3:GetBucketLogging",
        "s3:PutBucketLogging",
        "s3:GetBucketNotification",
        "s3:PutBucketNotification",
        "s3:GetBucketObjectLockConfiguration",
        "s3:PutBucketObjectLockConfiguration",
        "s3:GetAccelerateConfiguration",
        "s3:PutAccelerateConfiguration",
        "s3:GetBucketRequestPayment",
        "s3:PutBucketRequestPayment",
        "s3:GetBucketWebsite",
        "s3:PutBucketWebsite",
        "s3:DeleteBucketWebsite",
        "s3:GetReplicationConfiguration",
        "s3:PutReplicationConfiguration",
        "s3:GetIntelligentTieringConfiguration",
        "s3:PutIntelligentTieringConfiguration",
        "s3:DeleteIntelligentTieringConfiguration",
        "s3:ListBucketMultipartUploads",
        "s3:AbortMultipartUpload",
        "s3:GetBucketInventoryConfiguration",
        "s3:PutBucketInventoryConfiguration",
        "s3:DeleteBucketInventoryConfiguration",
        "s3:GetAnalyticsConfiguration",
        "s3:PutAnalyticsConfiguration",
        "s3:DeleteAnalyticsConfiguration",
        "s3:GetMetricsConfiguration",
        "s3:PutMetricsConfiguration",
        "s3:DeleteMetricsConfiguration",
        # Object operations (deploy workflows + Terraform state)
        "s3:GetObject",
        "s3:PutObject",
        "s3:DeleteObject",
        "s3:ListBucketVersions",
        "s3:GetObjectVersion",
        "s3:DeleteObjectVersion",
      ]
      resource = "*"
    }

    # ── ECR: repository management (Terraform) + image push (deploy) ──
    ecr = {
      actions = [
        # Repository CRUD (Terraform)
        "ecr:CreateRepository",
        "ecr:DeleteRepository",
        "ecr:DescribeRepositories",
        "ecr:PutLifecyclePolicy",
        "ecr:GetLifecyclePolicy",
        "ecr:DeleteLifecyclePolicy",
        "ecr:SetRepositoryPolicy",
        "ecr:GetRepositoryPolicy",
        "ecr:DeleteRepositoryPolicy",
        "ecr:TagResource",
        "ecr:UntagResource",
        "ecr:ListTagsForResource",
        # Replication configuration (Terraform — account-level singleton)
        "ecr:PutReplicationConfiguration",
        "ecr:DescribeReplicationConfigurations",
        "ecr:DescribeRegistry",
        # Image push/pull (deploy workflows)
        "ecr:GetAuthorizationToken",
        "ecr:BatchCheckLayerAvailability",
        "ecr:BatchGetImage",
        "ecr:GetDownloadUrlForLayer",
        "ecr:PutImage",
        "ecr:InitiateLayerUpload",
        "ecr:UploadLayerPart",
        "ecr:CompleteLayerUpload",
      ]
      resource = "*"
    }

    # ── Lambda: function management (Terraform) + code deploy + invoke ──
    lambda = {
      actions = [
        # Function CRUD (Terraform)
        "lambda:CreateFunction",
        "lambda:DeleteFunction",
        "lambda:GetFunction",
        "lambda:GetFunctionConfiguration",
        "lambda:UpdateFunctionCode",
        "lambda:UpdateFunctionConfiguration",
        "lambda:PublishVersion",
        "lambda:ListVersionsByFunction",
        # Alias management (Terraform + deploy)
        "lambda:CreateAlias",
        "lambda:DeleteAlias",
        "lambda:GetAlias",
        "lambda:UpdateAlias",
        # Permissions (Terraform)
        "lambda:AddPermission",
        "lambda:RemovePermission",
        "lambda:GetPolicy",
        # Event source mappings (Terraform)
        "lambda:CreateEventSourceMapping",
        "lambda:DeleteEventSourceMapping",
        "lambda:GetEventSourceMapping",
        "lambda:UpdateEventSourceMapping",
        # Function URLs (Terraform)
        "lambda:CreateFunctionUrlConfig",
        "lambda:DeleteFunctionUrlConfig",
        "lambda:GetFunctionUrlConfig",
        "lambda:UpdateFunctionUrlConfig",
        # Tags (Terraform)
        "lambda:TagResource",
        "lambda:UntagResource",
        "lambda:ListTags",
        # Health checks (deploy workflows)
        "lambda:InvokeFunction",
        # Concurrency (Terraform)
        "lambda:PutFunctionConcurrency",
        "lambda:DeleteFunctionConcurrency",
        "lambda:GetFunctionConcurrency",
        # Code signing (Terraform provider reads)
        "lambda:GetFunctionCodeSigningConfig",
        # Event invoke config (Terraform)
        "lambda:GetFunctionEventInvokeConfig",
        "lambda:PutFunctionEventInvokeConfig",
        "lambda:UpdateFunctionEventInvokeConfig",
        "lambda:DeleteFunctionEventInvokeConfig",
        # Layer management (Terraform provider reads layer metadata before attaching)
        "lambda:GetLayerVersion",
        "lambda:GetLayerVersionPolicy",
        "lambda:ListLayers",
        "lambda:ListLayerVersions",
        "lambda:PublishLayerVersion",
        # Lambda@Edge replication (CloudFront enables/disables this when attaching/removing a function on a distribution)
        "lambda:EnableReplication*",
        "lambda:DisableReplication*",
      ]
      resource = "*"
    }

    # ── CloudFront: distribution management (Terraform) + invalidation (deploy) ──
    cloudfront = {
      actions = [
        # Distribution CRUD (Terraform)
        "cloudfront:CreateDistribution",
        "cloudfront:UpdateDistribution",
        "cloudfront:DeleteDistribution",
        "cloudfront:GetDistribution",
        "cloudfront:ListDistributions",
        # Origin Access Control (Terraform)
        "cloudfront:CreateOriginAccessControl",
        "cloudfront:UpdateOriginAccessControl",
        "cloudfront:DeleteOriginAccessControl",
        "cloudfront:GetOriginAccessControl",
        "cloudfront:ListOriginAccessControls",
        # CloudFront Functions (Terraform)
        "cloudfront:CreateFunction",
        "cloudfront:UpdateFunction",
        "cloudfront:DeleteFunction",
        "cloudfront:GetFunction",
        "cloudfront:DescribeFunction",
        "cloudfront:PublishFunction",
        # Cache / origin request policies (Terraform)
        "cloudfront:CreateCachePolicy",
        "cloudfront:UpdateCachePolicy",
        "cloudfront:DeleteCachePolicy",
        "cloudfront:GetCachePolicy",
        "cloudfront:CreateOriginRequestPolicy",
        "cloudfront:UpdateOriginRequestPolicy",
        "cloudfront:DeleteOriginRequestPolicy",
        "cloudfront:GetOriginRequestPolicy",
        # VPC origins for internal load balancers (Terraform); a distribution that uses one
        # also needs GetVpcOrigin to create or update.
        "cloudfront:CreateVpcOrigin",
        "cloudfront:UpdateVpcOrigin",
        "cloudfront:DeleteVpcOrigin",
        "cloudfront:GetVpcOrigin",
        "cloudfront:ListVpcOrigins",
        # Tags (Terraform)
        "cloudfront:TagResource",
        "cloudfront:UntagResource",
        "cloudfront:ListTagsForResource",
        # Invalidation (deploy workflows)
        "cloudfront:CreateInvalidation",
        "cloudfront:GetInvalidation",
        # Distribution config read (Terraform provider)
        "cloudfront:GetDistributionConfig",
      ]
      resource = "*"
    }

    # ── ECS: cluster/service management (Terraform) + deploy + migrations ──
    ecs = {
      actions = [
        # Cluster CRUD (Terraform)
        "ecs:CreateCluster",
        "ecs:DeleteCluster",
        "ecs:DescribeClusters",
        "ecs:UpdateCluster",
        "ecs:PutClusterCapacityProviders",
        "ecs:DescribeCapacityProviders",
        # Service CRUD (Terraform + deploy)
        "ecs:CreateService",
        "ecs:UpdateService",
        "ecs:DeleteService",
        "ecs:DescribeServices",
        "ecs:ListServices",
        # Task definitions (Terraform + deploy)
        "ecs:RegisterTaskDefinition",
        "ecs:DeregisterTaskDefinition",
        "ecs:DescribeTaskDefinition",
        # Task execution (deploy — migrations runner)
        "ecs:RunTask",
        "ecs:DescribeTasks",
        "ecs:ListTasks",
        "ecs:StopTask",
        # Tags (Terraform)
        "ecs:TagResource",
        "ecs:UntagResource",
        "ecs:ListTagsForResource",
      ]
      resource = "*"
    }

    # ── DynamoDB: table management (Terraform) ──
    dynamodb = {
      actions = [
        "dynamodb:CreateTable",
        "dynamodb:DeleteTable",
        "dynamodb:DescribeTable",
        "dynamodb:UpdateTable",
        "dynamodb:DescribeTimeToLive",
        "dynamodb:UpdateTimeToLive",
        "dynamodb:DescribeContinuousBackups",
        "dynamodb:UpdateContinuousBackups",
        "dynamodb:TagResource",
        "dynamodb:UntagResource",
        "dynamodb:ListTagsOfResource",
        # State locking (also covered by terraform-backend with resource scope)
        "dynamodb:GetItem",
        "dynamodb:PutItem",
        "dynamodb:DeleteItem",
      ]
      resource = "*"
    }

    # ── IAM: role/policy/user management (Terraform) ──
    iam = {
      actions = [
        # Roles
        "iam:CreateRole",
        "iam:DeleteRole",
        "iam:GetRole",
        "iam:ListRoles",
        "iam:ListInstanceProfilesForRole",
        "iam:UpdateAssumeRolePolicy",
        "iam:PassRole",
        "iam:TagRole",
        # Instance profiles (the serving store's EC2 role)
        "iam:CreateInstanceProfile",
        "iam:DeleteInstanceProfile",
        "iam:GetInstanceProfile",
        "iam:AddRoleToInstanceProfile",
        "iam:RemoveRoleFromInstanceProfile",
        "iam:TagInstanceProfile",
        # Role policies (inline)
        "iam:PutRolePolicy",
        "iam:DeleteRolePolicy",
        "iam:GetRolePolicy",
        "iam:ListRolePolicies",
        # Role policies (managed)
        "iam:AttachRolePolicy",
        "iam:DetachRolePolicy",
        "iam:ListAttachedRolePolicies",
        # Managed policies
        "iam:CreatePolicy",
        "iam:DeletePolicy",
        "iam:GetPolicy",
        "iam:ListPolicyVersions",
        "iam:GetPolicyVersion",
        "iam:CreatePolicyVersion",
        "iam:DeletePolicyVersion",
        "iam:SetDefaultPolicyVersion",
        "iam:TagPolicy",
        # OIDC provider (Terraform — self-managing)
        "iam:CreateOpenIDConnectProvider",
        "iam:DeleteOpenIDConnectProvider",
        "iam:GetOpenIDConnectProvider",
        "iam:TagOpenIDConnectProvider",
        # Users (SES SMTP user)
        "iam:CreateUser",
        "iam:DeleteUser",
        "iam:GetUser",
        "iam:TagUser",
        "iam:ListAccessKeys",
        "iam:CreateAccessKey",
        "iam:DeleteAccessKey",
        "iam:ListAttachedUserPolicies",
        "iam:AttachUserPolicy",
        "iam:DetachUserPolicy",
      ]
      resource = "*"
    }

    kms = {
      actions = [
        "kms:CreateKey",
        "kms:DescribeKey",
        "kms:GetKeyPolicy",
        "kms:PutKeyPolicy",
        "kms:CreateAlias",
        "kms:DeleteAlias",
        "kms:ListAliases",
        "kms:ListResourceTags",
        "kms:TagResource",
        "kms:UntagResource",
        "kms:ScheduleKeyDeletion",
        "kms:EnableKeyRotation",
        "kms:DisableKeyRotation",
        "kms:GetKeyRotationStatus",
        # Required when services (e.g. AWS Backup) use a KMS key to encrypt data
        "kms:GenerateDataKey",
        "kms:GenerateDataKeyWithoutPlaintext",
        "kms:Decrypt",
        # Required by CreateBackupVault — AWS Backup calls CreateGrant on the
        # KMS key to establish ongoing encryption access for the vault
        "kms:CreateGrant",
        "kms:ListGrants",
        "kms:RevokeGrant",
      ]
      resource = "*"
    }

    # ── CloudWatch Logs: log group management (Terraform) ──
    logs = {
      actions = [
        "logs:CreateLogGroup",
        "logs:DeleteLogGroup",
        "logs:DescribeLogGroups",
        # Log streams (Terraform)
        "logs:CreateLogStream",
        "logs:DeleteLogStream",
        "logs:DescribeLogStreams",
        "logs:PutRetentionPolicy",
        "logs:DeleteRetentionPolicy",
        "logs:TagResource",
        "logs:UntagResource",
        "logs:ListTagsForResource",
        "logs:ListTagsLogGroup",
        "logs:TagLogGroup",
        # Metric filters (Terraform)
        "logs:PutMetricFilter",
        "logs:DeleteMetricFilter",
        "logs:DescribeMetricFilters",
        # WAF logging to a log group (Terraform)
        # https://docs.aws.amazon.com/waf/latest/developerguide/logging-cw-logs.html#logging-cw-logs-permissions
        "logs:CreateLogDelivery",
        "logs:DeleteLogDelivery",
        "logs:PutResourcePolicy",
        "logs:DescribeResourcePolicies",
      ]
      resource = "*"
    }

    # ── CloudWatch Metrics: DORA metrics (deploy) + dashboard reads ──
    cloudwatch = {
      actions = [
        "cloudwatch:PutMetricData",
        "cloudwatch:GetMetricData",
        "cloudwatch:GetMetricStatistics",
        "cloudwatch:ListMetrics",
      ]
      resource = "*"
    }

    # ── SQS and SNS: queue and topic management (Terraform: OpenNext revalidation, status events) ──
    # SNS joins this key rather than taking its own, since a new key renumbers every policy part
    # while this role is applying its own policy.
    sqs = {
      actions = [
        "sqs:CreateQueue",
        "sqs:DeleteQueue",
        "sqs:GetQueueAttributes",
        "sqs:SetQueueAttributes",
        "sqs:GetQueueUrl",
        "sqs:ListQueues",
        "sqs:TagQueue",
        "sqs:UntagQueue",
        "sqs:ListQueueTags",
        # Topics
        "sns:CreateTopic",
        "sns:DeleteTopic",
        "sns:GetTopicAttributes",
        "sns:SetTopicAttributes",
        "sns:ListTagsForResource",
        "sns:TagResource",
        "sns:UntagResource",
        # Subscriptions
        "sns:Subscribe",
        "sns:Unsubscribe",
        "sns:GetSubscriptionAttributes",
        "sns:SetSubscriptionAttributes",
        "sns:ListSubscriptionsByTopic",
      ]
      resource = "*"
    }

    # ── EC2 / VPC: network infrastructure and the serving store's instance (Terraform) ──
    # The store's actions sit in this key rather than their own, since a new key renumbers every
    # policy part while this role is applying its own policy.
    vpc = {
      actions = [
        # VPC
        "ec2:CreateVpc",
        "ec2:DeleteVpc",
        "ec2:DescribeVpcs",
        "ec2:ModifyVpcAttribute",
        "ec2:DescribeVpcAttribute",
        # Subnets
        "ec2:CreateSubnet",
        "ec2:DeleteSubnet",
        "ec2:DescribeSubnets",
        "ec2:ModifySubnetAttribute",
        # Security Groups
        "ec2:CreateSecurityGroup",
        "ec2:DeleteSecurityGroup",
        "ec2:DescribeSecurityGroups",
        "ec2:DescribeSecurityGroupRules",
        "ec2:AuthorizeSecurityGroupIngress",
        "ec2:RevokeSecurityGroupIngress",
        "ec2:AuthorizeSecurityGroupEgress",
        "ec2:RevokeSecurityGroupEgress",
        # Route Tables
        "ec2:CreateRouteTable",
        "ec2:DeleteRouteTable",
        "ec2:DescribeRouteTables",
        "ec2:CreateRoute",
        "ec2:DeleteRoute",
        "ec2:ReplaceRoute",
        "ec2:AssociateRouteTable",
        "ec2:DisassociateRouteTable",
        # Internet Gateway
        "ec2:CreateInternetGateway",
        "ec2:DeleteInternetGateway",
        "ec2:AttachInternetGateway",
        "ec2:DetachInternetGateway",
        "ec2:DescribeInternetGateways",
        # NAT Gateway
        "ec2:CreateNatGateway",
        "ec2:DeleteNatGateway",
        "ec2:DescribeNatGateways",
        # Elastic IP
        "ec2:AllocateAddress",
        "ec2:ReleaseAddress",
        "ec2:DescribeAddresses",
        # VPC Endpoints
        "ec2:CreateVpcEndpoint",
        "ec2:DeleteVpcEndpoints",
        "ec2:DescribeVpcEndpoints",
        "ec2:ModifyVpcEndpoint",
        # VPC Flow Logs
        "ec2:CreateFlowLogs",
        "ec2:DeleteFlowLogs",
        "ec2:DescribeFlowLogs",
        # Tags
        "ec2:CreateTags",
        "ec2:DeleteTags",
        "ec2:DescribeTags",
        # Read-only (data sources + plan)
        "ec2:DescribeAvailabilityZones",
        "ec2:DescribeAccountAttributes",
        "ec2:DescribeNetworkAcls",
        "ec2:DescribeNetworkInterfaces",
        "ec2:DescribePrefixLists",
        "ec2:DescribeManagedPrefixLists",
        "ec2:GetManagedPrefixListEntries",
        # EIP domain name attribute (Terraform provider reads)
        "ec2:DescribeAddressesAttribute",
        # Serving store: its instance, data volume and reserved address
        "ec2:RunInstances",
        "ec2:StartInstances",
        "ec2:StopInstances",
        "ec2:TerminateInstances",
        "ec2:DescribeInstances",
        "ec2:DescribeInstanceAttribute",
        "ec2:ModifyInstanceAttribute",
        "ec2:DescribeInstanceTypes",
        "ec2:DescribeImages",
        "ec2:CreateVolume",
        "ec2:DescribeVolumes",
        "ec2:ModifyVolume",
        "ec2:DescribeVolumesModifications",
        "ec2:AttachVolume",
        "ec2:DetachVolume",
        "ec2:CreateSubnetCidrReservation",
        "ec2:DeleteSubnetCidrReservation",
        "ec2:GetSubnetCidrReservations",
      ]
      resource = "*"
    }

    # ── RDS: Aurora Serverless cluster management (Terraform) ──
    rds = {
      actions = [
        # Cluster
        "rds:CreateDBCluster",
        "rds:DeleteDBCluster",
        "rds:DescribeDBClusters",
        "rds:ModifyDBCluster",
        # Instance
        "rds:CreateDBInstance",
        "rds:DeleteDBInstance",
        "rds:DescribeDBInstances",
        "rds:ModifyDBInstance",
        # Parameter groups
        "rds:CreateDBClusterParameterGroup",
        "rds:DeleteDBClusterParameterGroup",
        "rds:DescribeDBClusterParameterGroups",
        "rds:ModifyDBClusterParameterGroup",
        "rds:DescribeDBClusterParameters",
        # Subnet groups
        "rds:CreateDBSubnetGroup",
        "rds:DeleteDBSubnetGroup",
        "rds:DescribeDBSubnetGroups",
        "rds:ModifyDBSubnetGroup",
        # Tags
        "rds:AddTagsToResource",
        "rds:RemoveTagsFromResource",
        "rds:ListTagsForResource",
        # Read-only (plan)
        "rds:DescribeDBEngineVersions",
        "rds:DescribeGlobalClusters",
        "rds:DescribeOrderableDBInstanceOptions",
        "rds:DisableHttpEndpoint",
        "rds:EnableHttpEndpoint",

      ]
      resource = "*"
    }

    # ── Secrets Manager: secret management (Terraform) ──
    secretsmanager = {
      actions = [
        "secretsmanager:CreateSecret",
        "secretsmanager:DeleteSecret",
        "secretsmanager:DescribeSecret",
        "secretsmanager:UpdateSecret",
        "secretsmanager:GetSecretValue",
        "secretsmanager:PutSecretValue",
        "secretsmanager:GetResourcePolicy",
        "secretsmanager:PutResourcePolicy",
        "secretsmanager:DeleteResourcePolicy",
        "secretsmanager:TagResource",
        "secretsmanager:UntagResource",
        "secretsmanager:RotateSecret",
        "secretsmanager:CancelRotateSecret",
        "secretsmanager:ReplicateSecretToRegions",
        "secretsmanager:RemoveRegionsFromReplication",
      ]
      resource = "*"
    }

    # ── SES: email domain and receipt rules (Terraform) ──
    ses = {
      actions = [
        # Domain identity + DKIM
        "ses:VerifyDomainIdentity",
        "ses:DeleteIdentity",
        "ses:GetIdentityVerificationAttributes",
        "ses:VerifyDomainDkim",
        "ses:GetIdentityDkimAttributes",
        "ses:GetIdentityNotificationAttributes",
        # Mail from
        "ses:SetIdentityMailFromDomain",
        "ses:GetIdentityMailFromDomainAttributes",
        # Configuration set
        "ses:CreateConfigurationSet",
        "ses:DeleteConfigurationSet",
        "ses:DescribeConfigurationSet",
        "ses:CreateConfigurationSetEventDestination",
        "ses:DeleteConfigurationSetEventDestination",
        "ses:UpdateConfigurationSetEventDestination",
        # Receipt rules
        "ses:CreateReceiptRuleSet",
        "ses:DeleteReceiptRuleSet",
        "ses:DescribeReceiptRuleSet",
        "ses:CreateReceiptRule",
        "ses:DeleteReceiptRule",
        "ses:DescribeReceiptRule",
        "ses:UpdateReceiptRule",
        "ses:SetActiveReceiptRuleSet",
        # Quota (Terraform reads)
        "ses:GetSendQuota",
        # Active receipt rule set (Terraform provider reads)
        "ses:DescribeActiveReceiptRuleSet",
        # Account suppression list (aws_sesv2_account_suppression_attributes)
        "ses:PutAccountSuppressionAttributes",
        "ses:GetAccount",
      ]
      resource = "*"
    }

    waf = {
      actions = [
        "wafv2:CreateWebACL",
        "wafv2:DeleteWebACL",
        "wafv2:UpdateWebACL",
        "wafv2:GetWebACL",
        "wafv2:ListWebACLs",
        "wafv2:CreateIPSet",
        "wafv2:DeleteIPSet",
        "wafv2:UpdateIPSet",
        "wafv2:GetIPSet",
        "wafv2:ListIPSets",
        "wafv2:GetLoggingConfiguration",
        "wafv2:PutLoggingConfiguration",
        "wafv2:DeleteLoggingConfiguration",
        "wafv2:AssociateWebACL",
        "wafv2:DisassociateWebACL",
        "wafv2:GetWebACLForResource",
        "wafv2:ListResourcesForWebACL",
        "wafv2:TagResource",
        "wafv2:UntagResource",
        "wafv2:ListTagsForResource",
        # Managed rule group metadata (Terraform provider reads during plan)
        "wafv2:DescribeManagedRuleGroup",
        "wafv2:ListAvailableManagedRuleGroupVersions",
      ]
      resource = "*"
    }

    # ── Route53: hosted zones + DNS records (Terraform + deploy) ──
    route53 = {
      actions = [
        # Hosted zone CRUD (Terraform)
        "route53:CreateHostedZone",
        "route53:DeleteHostedZone",
        "route53:GetHostedZone",
        "route53:ListHostedZones",
        "route53:UpdateHostedZoneComment",
        # Records (Terraform + deploy-docs)
        "route53:ChangeResourceRecordSets",
        "route53:ListResourceRecordSets",
        "route53:GetChange",
        # Health checks (Terraform - site availability alert)
        "route53:CreateHealthCheck",
        "route53:DeleteHealthCheck",
        "route53:GetHealthCheck",
        "route53:UpdateHealthCheck",
        "route53:ListHealthChecks",
        # Tags (Terraform)
        "route53:ListTagsForResource",
        "route53:ChangeTagsForResource",
        # Resolver DNS Firewall and query logs, for the sandboxes' network. They join this key
        # because a new one renumbers every policy part.
        "route53resolver:CreateFirewallDomainList",
        "route53resolver:DeleteFirewallDomainList",
        "route53resolver:GetFirewallDomainList",
        "route53resolver:UpdateFirewallDomains",
        "route53resolver:ListFirewallDomains",
        "route53resolver:CreateFirewallRuleGroup",
        "route53resolver:DeleteFirewallRuleGroup",
        "route53resolver:GetFirewallRuleGroup",
        "route53resolver:CreateFirewallRule",
        "route53resolver:DeleteFirewallRule",
        "route53resolver:UpdateFirewallRule",
        "route53resolver:ListFirewallRules",
        "route53resolver:AssociateFirewallRuleGroup",
        "route53resolver:DisassociateFirewallRuleGroup",
        "route53resolver:GetFirewallRuleGroupAssociation",
        "route53resolver:UpdateFirewallRuleGroupAssociation",
        "route53resolver:GetFirewallConfig",
        "route53resolver:ListFirewallConfigs",
        "route53resolver:UpdateFirewallConfig",
        "route53resolver:CreateResolverQueryLogConfig",
        "route53resolver:DeleteResolverQueryLogConfig",
        "route53resolver:GetResolverQueryLogConfig",
        "route53resolver:AssociateResolverQueryLogConfig",
        "route53resolver:DisassociateResolverQueryLogConfig",
        "route53resolver:GetResolverQueryLogConfigAssociation",
        "route53resolver:ListTagsForResource",
        "route53resolver:TagResource",
        "route53resolver:UntagResource",
      ]
      resource = "*"
    }

    # ── Location Service: place index (Terraform) ──
    location-service = {
      actions = [
        "geo:CreatePlaceIndex",
        "geo:DeletePlaceIndex",
        "geo:DescribePlaceIndex",
        "geo:UpdatePlaceIndex",
        "geo:TagResource",
        "geo:UntagResource",
        "geo:ListTagsForResource",
      ]
      resource = "*"
    }

    # ── Timestream: database + table (Terraform) ──
    timestream = {
      actions = [
        "timestream:CreateDatabase",
        "timestream:DeleteDatabase",
        "timestream:DescribeDatabase",
        "timestream:UpdateDatabase",
        "timestream:CreateTable",
        "timestream:DeleteTable",
        "timestream:DescribeTable",
        "timestream:UpdateTable",
        "timestream:TagResource",
        "timestream:UntagResource",
        "timestream:ListTagsForResource",
        "timestream:DescribeEndpoints",
      ]
      resource = "*"
    }

    # ── Kinesis: data stream (Terraform) ──
    kinesis = {
      actions = [
        "kinesis:CreateStream",
        "kinesis:DeleteStream",
        "kinesis:DescribeStream",
        "kinesis:DescribeStreamSummary",
        "kinesis:IncreaseStreamRetentionPeriod",
        "kinesis:DecreaseStreamRetentionPeriod",
        "kinesis:UpdateShardCount",
        "kinesis:AddTagsToStream",
        "kinesis:RemoveTagsFromStream",
        "kinesis:ListTagsForStream",
        # Required to manage server-side (SSE-KMS) encryption on the stream.
        "kinesis:StartStreamEncryption",
        "kinesis:StopStreamEncryption",
      ]
      resource = "*"
    }

    # ── IoT Core: topic rules + policies + device registry + logging (Terraform) ──
    iot = {
      actions = [
        # Topic rules
        "iot:CreateTopicRule",
        "iot:DeleteTopicRule",
        "iot:GetTopicRule",
        "iot:ReplaceTopicRule",
        # Policies
        "iot:CreatePolicy",
        "iot:DeletePolicy",
        "iot:GetPolicy",
        "iot:ListPolicyVersions",
        "iot:DeletePolicyVersion",
        "iot:CreatePolicyVersion",
        # Device registry (thing type + group)
        "iot:CreateThingType",
        "iot:DescribeThingType",
        "iot:DeprecateThingType",
        "iot:DeleteThingType",
        "iot:CreateThingGroup",
        "iot:DescribeThingGroup",
        "iot:UpdateThingGroup",
        "iot:DeleteThingGroup",
        # Logging
        "iot:SetLoggingOptions",
        "iot:GetLoggingOptions",
        "iot:SetV2LoggingOptions",
        "iot:GetV2LoggingOptions",
        # Tags
        "iot:TagResource",
        "iot:UntagResource",
        "iot:ListTagsForResource",
        # Endpoint (data source)
        "iot:DescribeEndpoint",
        # Fleet indexing (account-level singleton; update + read for refresh)
        "iot:UpdateIndexingConfiguration",
        "iot:GetIndexingConfiguration",
        # Topic rule listing (Terraform provider reads)
        "iot:ListTopicRules",
      ]
      resource = "*"
    }

    # ── Cognito: identity pools only (Terraform) ──
    # Note: cognito-idp (User Pools) removed — no User Pool resources exist
    cognito = {
      actions = [
        "cognito-identity:CreateIdentityPool",
        "cognito-identity:DeleteIdentityPool",
        "cognito-identity:DescribeIdentityPool",
        "cognito-identity:UpdateIdentityPool",
        "cognito-identity:SetIdentityPoolRoles",
        "cognito-identity:GetIdentityPoolRoles",
        "cognito-identity:TagResource",
        "cognito-identity:UntagResource",
        "cognito-identity:ListTagsForResource",
      ]
      resource = "*"
    }

    # ── Terraform backend: resource-scoped state access ──
    terraform-backend = {
      actions = [
        "s3:GetObject",
        "s3:PutObject",
        "s3:ListBucket",
        "dynamodb:GetItem",
        "dynamodb:PutItem",
        "dynamodb:DeleteItem",
      ]
      resource = [
        "arn:aws:s3:::open-jii-terraform-state-${var.environment}",
        "arn:aws:s3:::open-jii-terraform-state-${var.environment}/*",
        "arn:aws:dynamodb:${var.aws_region}:${data.aws_caller_identity.current.account_id}:table/terraform-state-lock",
      ]
    }

    # ── SSM: parameter management (Terraform) + deploy config reads ──
    ssm = {
      actions = [
        # Parameter CRUD (Terraform)
        "ssm:PutParameter",
        "ssm:GetParameter",
        "ssm:GetParameters",
        "ssm:DeleteParameter",
        "ssm:DescribeParameters",
        "ssm:AddTagsToResource",
        "ssm:RemoveTagsFromResource",
        "ssm:ListTagsForResource",
        # Deploy (get-infrastructure-config composite action)
        "ssm:GetParametersByPath",
      ]
      resource = "*"
    }

    # ── ALB: load balancer management (Terraform) ──
    alb = {
      actions = [
        # Load balancer
        "elasticloadbalancing:CreateLoadBalancer",
        "elasticloadbalancing:DeleteLoadBalancer",
        "elasticloadbalancing:DescribeLoadBalancers",
        "elasticloadbalancing:ModifyLoadBalancerAttributes",
        "elasticloadbalancing:DescribeLoadBalancerAttributes",
        # Target groups
        "elasticloadbalancing:CreateTargetGroup",
        "elasticloadbalancing:DeleteTargetGroup",
        "elasticloadbalancing:DescribeTargetGroups",
        "elasticloadbalancing:ModifyTargetGroup",
        "elasticloadbalancing:DescribeTargetGroupAttributes",
        "elasticloadbalancing:ModifyTargetGroupAttributes",
        # Listeners
        "elasticloadbalancing:CreateListener",
        "elasticloadbalancing:DeleteListener",
        "elasticloadbalancing:DescribeListeners",
        "elasticloadbalancing:ModifyListener",
        # Listener rules
        "elasticloadbalancing:CreateRule",
        "elasticloadbalancing:DeleteRule",
        "elasticloadbalancing:DescribeRules",
        "elasticloadbalancing:ModifyRule",
        # Tags
        "elasticloadbalancing:AddTags",
        "elasticloadbalancing:RemoveTags",
        "elasticloadbalancing:DescribeTags",
        # Health (deploy verification)
        "elasticloadbalancing:DescribeTargetHealth",
        # Listener certificates (HTTPS cert attachments)
        "elasticloadbalancing:AddListenerCertificates",
        "elasticloadbalancing:DescribeListenerCertificates",
        "elasticloadbalancing:RemoveListenerCertificates",
        # Listener attributes (Terraform provider reads)
        "elasticloadbalancing:DescribeListenerAttributes",
        "elasticloadbalancing:ModifyListenerAttributes",
      ]
      resource = "*"
    }

    # ── EventBridge: rules + targets (Terraform) ──
    eventbridge = {
      actions = [
        "events:PutRule",
        "events:DeleteRule",
        "events:DescribeRule",
        "events:ListRules",
        "events:PutTargets",
        "events:RemoveTargets",
        "events:ListTargetsByRule",
        "events:TagResource",
        "events:UntagResource",
        "events:ListTagsForResource",
      ]
      resource = "*"
    }

    # ── ACM: certificate management (Terraform) ──
    acm = {
      actions = [
        "acm:RequestCertificate",
        "acm:DeleteCertificate",
        "acm:DescribeCertificate",
        "acm:ListCertificates",
        "acm:GetCertificate",
        "acm:AddTagsToCertificate",
        "acm:RemoveTagsFromCertificate",
        "acm:ListTagsForCertificate",
      ]
      resource = "*"
    }

    # ── Service Discovery: Cloud Map namespace + service (Terraform) ──
    servicediscovery = {
      actions = [
        "servicediscovery:CreatePrivateDnsNamespace",
        "servicediscovery:DeleteNamespace",
        "servicediscovery:GetNamespace",
        "servicediscovery:ListNamespaces",
        "servicediscovery:GetOperation",
        "servicediscovery:CreateService",
        "servicediscovery:DeleteService",
        "servicediscovery:GetService",
        "servicediscovery:ListServices",
        "servicediscovery:UpdateService",
        "servicediscovery:TagResource",
        "servicediscovery:UntagResource",
        "servicediscovery:ListTagsForResource",
      ]
      resource = "*"
    }

    # ── Application Auto Scaling: ECS scaling (Terraform) ──
    autoscaling = {
      actions = [
        "application-autoscaling:RegisterScalableTarget",
        "application-autoscaling:DeregisterScalableTarget",
        "application-autoscaling:DescribeScalableTargets",
        "application-autoscaling:PutScalingPolicy",
        "application-autoscaling:DeleteScalingPolicy",
        "application-autoscaling:DescribeScalingPolicies",
        "application-autoscaling:TagResource",
        "application-autoscaling:UntagResource",
        "application-autoscaling:ListTagsForResource",
      ]
      resource = "*"
    }

    sts = {
      actions = [
        "sts:GetCallerIdentity",
      ]
      resource = "*"
    }

    firehose = {
      actions = [
        "firehose:CreateDeliveryStream",
        "firehose:DeleteDeliveryStream",
        "firehose:DescribeDeliveryStream",
        "firehose:UpdateDestination",
        "firehose:StartDeliveryStreamEncryption",
        "firehose:StopDeliveryStreamEncryption",
        "firehose:TagDeliveryStream",
        "firehose:UntagDeliveryStream",
        "firehose:ListTagsForDeliveryStream",
      ]
      resource = "*"
    }

    grafana = {
      actions = [
        "grafana:CreateWorkspace",
        "grafana:DeleteWorkspace",
        "grafana:DescribeWorkspace",
        "grafana:ListWorkspaces",
        "grafana:UpdateWorkspace",
        "grafana:UpdateWorkspaceAuthentication",
        "grafana:UpdateWorkspaceConfiguration",
        "grafana:AssociateLicense",
        "grafana:DisassociateLicense",
        "grafana:ListPermissions",
        "grafana:UpdatePermissions",
        "grafana:CreateWorkspaceApiKey",
        "grafana:DeleteWorkspaceApiKey",
        "grafana:DescribeWorkspaceApiKey",
        "grafana:ListWorkspaceApiKeys",
        "grafana:CreateWorkspaceServiceAccount",
        "grafana:DeleteWorkspaceServiceAccount",
        "grafana:DescribeWorkspaceServiceAccount",
        "grafana:ListWorkspaceServiceAccounts",
        "grafana:CreateWorkspaceServiceAccountToken",
        "grafana:DeleteWorkspaceServiceAccountToken",
        "grafana:ListWorkspaceServiceAccountTokens",
        "grafana:DescribeWorkspaceConfiguration",
        "grafana:TagResource",
        "grafana:ListTagsForResource",
        "grafana:UntagResource"
      ]
      resource = "*"
    }

    sso = {
      actions = [
        "sso:DescribeRegisteredRegions",
        "sso:CreateManagedApplicationInstance",
        "sso:DeleteManagedApplicationInstance",
        "sso:GetManagedApplicationInstance",
        "sso:GetSharedSsoConfiguration",
        "sso:ListDirectoryAssociations"
      ]
      resource = "*"
    }

    cloudtrail = {
      actions = [
        "cloudtrail:CreateTrail",
        "cloudtrail:UpdateTrail",
        "cloudtrail:DeleteTrail",
        "cloudtrail:DescribeTrails",
        "cloudtrail:GetTrail",
        "cloudtrail:GetTrailStatus",
        "cloudtrail:StartLogging",
        "cloudtrail:StopLogging",
        "cloudtrail:PutEventSelectors",
        "cloudtrail:GetEventSelectors",
        "cloudtrail:AddTags",
        "cloudtrail:RemoveTags",
        "cloudtrail:ListTags",
      ]
      resource = "*"
    }

    # ── AWS Backup: vault + plan + selection management (Terraform) ──
    backup = {
      actions = [
        "backup:CreateBackupVault",
        "backup:DeleteBackupVault",
        "backup:DescribeBackupVault",
        "backup:ListBackupVaults",
        "backup:TagResource",
        "backup:UntagResource",
        "backup:ListTags",
        "backup:CreateBackupPlan",
        "backup:DeleteBackupPlan",
        "backup:DescribeBackupPlan",
        "backup:GetBackupPlan",
        "backup:UpdateBackupPlan",
        "backup:CreateBackupSelection",
        "backup:DeleteBackupSelection",
        "backup:GetBackupSelection",
        "backup:ListBackupSelections",
        "backup:ListBackupPlans",
        "backup:GetBackupVaultAccessPolicy",
        "backup:PutBackupVaultAccessPolicy",
        "backup:DeleteBackupVaultAccessPolicy",
        "backup:GetBackupVaultNotifications",
      ]
      resource = "*"
    }

    # ── backup-storage: internal AWS Backup service permission ──
    # Required by CreateBackupVault — AWS Backup uses this internally to
    # provision the underlying storage capsule for the vault.
    backup-storage = {
      actions = [
        "backup-storage:MountCapsule",
      ]
      resource = "*"
    }

    # ── Inspector v2: account-level enablement (Terraform) ──
    inspector2 = {
      actions = [
        # Enable/disable scanning (create, update, destroy)
        "inspector2:Enable",
        "inspector2:Disable",
        # Read current account status (plan/refresh)
        "inspector2:BatchGetAccountStatus",
        # Provider reads during plan
        "inspector2:ListAccountPermissions",
      ]
      resource = "*"
    }

    # ── Inspector v2: service-linked role creation (first-time enablement) ──
    inspector2-slr = {
      actions = [
        "iam:CreateServiceLinkedRole",
      ]
      resource = "arn:aws:iam::*:role/aws-service-role/inspector2.amazonaws.com/AWSServiceRoleForAmazonInspector2"
    }

    # ── ECR replication: service-linked role creation (first-time enablement) ──
    # Also CloudFront's VPC origin role, needed by the first VPC origin in an account, and Route 53
    # Resolver's, needed by the first DNS query log. A key of their own would shift every later
    # statement into another managed policy, and the deploy role would briefly lose grants while it
    # rewrites them.
    ecr-replication-slr = {
      actions = [
        "iam:CreateServiceLinkedRole",
      ]
      resource = [
        "arn:aws:iam::*:role/aws-service-role/replication.ecr.amazonaws.com/AWSServiceRoleForECRReplication",
        "arn:aws:iam::*:role/aws-service-role/vpcorigin.cloudfront.amazonaws.com/AWSServiceRoleForCloudFrontVPCOrigin",
        "arn:aws:iam::*:role/aws-service-role/route53resolver.amazonaws.com/AWSServiceRoleForRoute53Resolver",
      ]
    }
  }

  # When enabled_services is null, fall back to all keys so the filter below is a no-op
  enabled_service_keys = var.enabled_services != null ? var.enabled_services : keys(local.service_policies)

  active_service_policies = {
    for k, v in local.service_policies : k => v if contains(local.enabled_service_keys, k)
  }

  # Combine all service permissions into comprehensive policy statements
  all_policy_statements = [
    for service_key, service_config in local.active_service_policies : {
      Effect   = "Allow"
      Action   = service_config.actions
      Resource = service_config.resource
      Sid      = "${title(replace(service_key, "-", ""))}Permissions"
    }
  ]

  # Split into managed policies (AWS allows max 10 managed per role, 6,144 chars each)
  num_policy_parts    = 10
  statements_per_part = ceil(length(local.all_policy_statements) / local.num_policy_parts)

  # Create a map of policy parts for for_each
  policy_parts = {
    for i in range(local.num_policy_parts) : tostring(i + 1) => slice(
      local.all_policy_statements,
      i * local.statements_per_part,
      min((i + 1) * local.statements_per_part, length(local.all_policy_statements))
    ) if i * local.statements_per_part < length(local.all_policy_statements)
  }
}

# Managed policies instead of inline — AWS inline limit is 10,240 chars
# combined per role, which enumerated actions exceed. Managed policies
# allow 6,144 chars each × 10 per role = 61,440 chars total capacity.
resource "aws_iam_policy" "oidc_role_policies" {
  for_each = local.policy_parts

  name = "${var.role_name}Policy${each.key}"
  path = "/"

  policy = jsonencode({
    Version   = "2012-10-17"
    Statement = each.value
  })
}

resource "aws_iam_role_policy_attachment" "oidc_role_policy_attachments" {
  for_each = local.policy_parts

  role       = aws_iam_role.oidc_role.name
  policy_arn = aws_iam_policy.oidc_role_policies[each.key].arn
}

# Read-only, since pull request plans run code from any branch.
resource "aws_iam_role" "plan_role" {
  count = var.plan_role_github_environment == null ? 0 : 1

  name = var.plan_role_name

  assume_role_policy = jsonencode({
    Version = "2012-10-17",
    Statement = [
      {
        Effect = "Allow",
        Principal = {
          Federated = aws_iam_openid_connect_provider.github.arn
        },
        Action = "sts:AssumeRoleWithWebIdentity",
        Condition = {
          "StringEquals" : {
            "token.actions.githubusercontent.com:aud" : "sts.amazonaws.com",
            "token.actions.githubusercontent.com:sub" : "repo:${var.repository}:environment:${var.plan_role_github_environment}"
          }
        }
      }
    ]
  })
}

# A pull request plan skips the refresh, so it reads the state and the data sources and nothing
# else. The role allows exactly those reads. A data source added later fails its plan with an access
# error that names the action to add here.
resource "aws_iam_role_policy" "plan_role_reads" {
  count = length(aws_iam_role.plan_role)

  name = "${var.plan_role_name}Reads"
  role = aws_iam_role.plan_role[0].id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      # Of the state bucket, only the two roots' current state. The saved release plans in the same
      # bucket stay out of reach.
      {
        Effect   = "Allow"
        Action   = ["s3:ListBucket"]
        Resource = "arn:aws:s3:::open-jii-terraform-state-${var.environment}"
      },
      {
        Effect = "Allow"
        Action = ["s3:GetObject"]
        Resource = [
          "arn:aws:s3:::open-jii-terraform-state-${var.environment}/terraform.tfstate",
          "arn:aws:s3:::open-jii-terraform-state-${var.environment}/foundation/terraform.tfstate",
        ]
      },
      # The backend reads the state's checksum from the lock table, and the environment roots read
      # the table itself through a data source.
      {
        Effect = "Allow"
        Action = [
          "dynamodb:DescribeContinuousBackups",
          "dynamodb:DescribeTable",
          "dynamodb:DescribeTimeToLive",
          "dynamodb:GetItem",
          "dynamodb:ListTagsOfResource",
        ]
        Resource = "arn:aws:dynamodb:${var.aws_region}:${data.aws_caller_identity.current.account_id}:table/terraform-state-lock"
      },
      {
        Effect   = "Allow"
        Action   = ["dynamodb:DescribeTable"]
        Resource = "arn:aws:dynamodb:${var.aws_region}:${data.aws_caller_identity.current.account_id}:table/open-jii-${var.environment}-*"
      },
      {
        Effect   = "Allow"
        Action   = ["iam:GetRole"]
        Resource = aws_iam_role.oidc_role.arn
      },
      {
        Effect   = "Allow"
        Action   = ["iam:GetOpenIDConnectProvider"]
        Resource = aws_iam_openid_connect_provider.github.arn
      },
      {
        Effect   = "Allow"
        Action   = ["ssm:GetParameter"]
        Resource = "arn:aws:ssm:${var.aws_region}::parameter/aws/service/ami-amazon-linux-latest/*"
      },
      # These actions name no resource. The provider reads the Kinesis account limits while planning
      # a stream, to check its shard count, and skips the check without saying so when denied.
      {
        Effect = "Allow"
        Action = [
          "ec2:DescribeAvailabilityZones",
          "ec2:DescribeManagedPrefixLists",
          "ec2:DescribeSubnets",
          "ec2:GetManagedPrefixListEntries",
          "iot:DescribeEndpoint",
          "kinesis:DescribeLimits",
        ]
        Resource = "*"
      },
    ]
  })
}

# Applies the foundation root: CI's roles, the GitHub trust and the state backend. It may edit its
# own policy, so the boundary, which no CI role can edit, caps what that policy can grant. A
# GithubActions* role it creates can still carry any policy, so it is admin by delegation and the
# environment's reviewers are the real gate.
resource "aws_iam_role" "foundation_role" {
  count = var.foundation_role_github_environment == null ? 0 : 1

  name                 = var.foundation_role_name
  permissions_boundary = "arn:aws:iam::${data.aws_caller_identity.current.account_id}:policy/${var.foundation_role_boundary_name}"

  assume_role_policy = jsonencode({
    Version = "2012-10-17",
    Statement = [
      {
        Effect = "Allow",
        Principal = {
          Federated = aws_iam_openid_connect_provider.github.arn
        },
        Action = "sts:AssumeRoleWithWebIdentity",
        Condition = merge(
          {
            "StringEquals" : {
              "token.actions.githubusercontent.com:aud" : "sts.amazonaws.com",
              "token.actions.githubusercontent.com:sub" : "repo:${var.repository}:environment:${var.foundation_role_github_environment}"
            }
          },
          var.foundation_role_allowed_refs == null ? {} : {
            "StringLike" : {
              "token.actions.githubusercontent.com:ref" : var.foundation_role_allowed_refs
            }
          }
        )
      }
    ]
  })
}

resource "aws_iam_role_policy" "foundation_role" {
  count = length(aws_iam_role.foundation_role)

  name = "${var.foundation_role_name}Policy"
  role = aws_iam_role.foundation_role[0].id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid    = "ManageCiRoles"
        Effect = "Allow"
        Action = [
          "iam:GetRole",
          "iam:CreateRole",
          "iam:DeleteRole",
          "iam:UpdateRole",
          "iam:UpdateAssumeRolePolicy",
          "iam:TagRole",
          "iam:UntagRole",
          "iam:ListInstanceProfilesForRole",
          "iam:GetRolePolicy",
          "iam:PutRolePolicy",
          "iam:DeleteRolePolicy",
          "iam:ListRolePolicies",
          "iam:AttachRolePolicy",
          "iam:DetachRolePolicy",
          "iam:ListAttachedRolePolicies",
          "iam:GetPolicy",
          "iam:CreatePolicy",
          "iam:DeletePolicy",
          "iam:TagPolicy",
          "iam:UntagPolicy",
          "iam:GetPolicyVersion",
          "iam:ListPolicyVersions",
          "iam:CreatePolicyVersion",
          "iam:DeletePolicyVersion",
          "iam:SetDefaultPolicyVersion",
        ]
        Resource = [
          "arn:aws:iam::${data.aws_caller_identity.current.account_id}:role/GithubActions*",
          "arn:aws:iam::${data.aws_caller_identity.current.account_id}:policy/GithubActions*",
        ]
      },
      {
        Sid    = "ManageGithubTrust"
        Effect = "Allow"
        Action = [
          "iam:GetOpenIDConnectProvider",
          "iam:CreateOpenIDConnectProvider",
          "iam:DeleteOpenIDConnectProvider",
          "iam:UpdateOpenIDConnectProviderThumbprint",
          "iam:AddClientIDToOpenIDConnectProvider",
          "iam:RemoveClientIDFromOpenIDConnectProvider",
          "iam:TagOpenIDConnectProvider",
          "iam:UntagOpenIDConnectProvider",
        ]
        Resource = "arn:aws:iam::${data.aws_caller_identity.current.account_id}:oidc-provider/token.actions.githubusercontent.com"
      },
      {
        Sid    = "ManageStateBucket"
        Effect = "Allow"
        Action = [
          "s3:CreateBucket",
          "s3:ListBucket",
          "s3:GetBucketLocation",
          "s3:GetBucketPolicy",
          "s3:PutBucketPolicy",
          "s3:DeleteBucketPolicy",
          "s3:GetBucketAcl",
          "s3:PutBucketAcl",
          "s3:GetBucketCORS",
          "s3:GetBucketWebsite",
          "s3:GetBucketVersioning",
          "s3:PutBucketVersioning",
          "s3:GetAccelerateConfiguration",
          "s3:GetBucketRequestPayment",
          "s3:GetBucketLogging",
          "s3:GetLifecycleConfiguration",
          "s3:PutLifecycleConfiguration",
          "s3:GetReplicationConfiguration",
          "s3:GetEncryptionConfiguration",
          "s3:PutEncryptionConfiguration",
          "s3:GetBucketObjectLockConfiguration",
          "s3:GetBucketTagging",
          "s3:PutBucketTagging",
          "s3:GetBucketOwnershipControls",
          "s3:PutBucketOwnershipControls",
          "s3:GetBucketPublicAccessBlock",
          "s3:PutBucketPublicAccessBlock",
        ]
        Resource = "arn:aws:s3:::open-jii-terraform-state-${var.environment}"
      },
      {
        Sid    = "FoundationStateAndPlans"
        Effect = "Allow"
        Action = [
          "s3:GetObject",
          "s3:PutObject",
          "s3:DeleteObject",
        ]
        Resource = [
          "arn:aws:s3:::open-jii-terraform-state-${var.environment}/foundation/*",
          "arn:aws:s3:::open-jii-terraform-state-${var.environment}/plans/foundation-*",
        ]
      },
      {
        Sid    = "ManageStateLock"
        Effect = "Allow"
        Action = [
          "dynamodb:CreateTable",
          "dynamodb:DescribeTable",
          "dynamodb:UpdateTable",
          "dynamodb:DescribeContinuousBackups",
          "dynamodb:UpdateContinuousBackups",
          "dynamodb:DescribeTimeToLive",
          "dynamodb:ListTagsOfResource",
          "dynamodb:TagResource",
          "dynamodb:UntagResource",
          "dynamodb:GetItem",
          "dynamodb:PutItem",
          "dynamodb:DeleteItem",
        ]
        Resource = "arn:aws:dynamodb:${var.aws_region}:${data.aws_caller_identity.current.account_id}:table/terraform-state-lock"
      },
    ]
  })
}

# The deploy role's broad IAM, S3 and DynamoDB rights would otherwise let an environment root
# change CI's existing access. A deny outranks every allow, so only the foundation role can change
# the objects named here. New users and roles are OJD-2011's work.
resource "aws_iam_role_policy" "oidc_role_ci_access_guard" {
  count = length(aws_iam_role.foundation_role)

  name = "${var.role_name}CiAccessGuard"
  role = aws_iam_role.oidc_role.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid    = "NoChangesToCiRolesOrTrust"
        Effect = "Deny"
        Action = [
          "iam:Add*",
          "iam:Attach*",
          "iam:Create*",
          "iam:Delete*",
          "iam:Detach*",
          "iam:Put*",
          "iam:Remove*",
          "iam:SetDefaultPolicyVersion",
          "iam:Tag*",
          "iam:Untag*",
          "iam:Update*",
        ]
        Resource = [
          "arn:aws:iam::${data.aws_caller_identity.current.account_id}:role/GithubActions*",
          "arn:aws:iam::${data.aws_caller_identity.current.account_id}:policy/GithubActions*",
          "arn:aws:iam::${data.aws_caller_identity.current.account_id}:policy/${var.foundation_role_boundary_name}",
          "arn:aws:iam::${data.aws_caller_identity.current.account_id}:oidc-provider/token.actions.githubusercontent.com",
        ]
      },
      {
        Sid    = "NoChangesToStateBucketSettings"
        Effect = "Deny"
        Action = [
          "s3:DeleteBucket*",
          "s3:PutAccelerateConfiguration",
          "s3:PutBucket*",
          "s3:PutEncryptionConfiguration",
          "s3:PutLifecycleConfiguration",
          "s3:PutReplicationConfiguration",
        ]
        Resource = "arn:aws:s3:::open-jii-terraform-state-${var.environment}"
      },
      {
        # The state object only: the deploy role plans the foundation root with its lock, so it
        # writes and deletes foundation/terraform.tfstate.tflock.
        Sid    = "NoChangesToFoundationState"
        Effect = "Deny"
        Action = [
          "s3:DeleteObject*",
          "s3:PutObject*",
        ]
        Resource = "arn:aws:s3:::open-jii-terraform-state-${var.environment}/foundation/terraform.tfstate"
      },
      {
        Sid    = "NoChangesToLockTableSettings"
        Effect = "Deny"
        Action = [
          "dynamodb:DeleteTable",
          "dynamodb:TagResource",
          "dynamodb:UntagResource",
          "dynamodb:UpdateContinuousBackups",
          "dynamodb:UpdateTable",
          "dynamodb:UpdateTimeToLive",
        ]
        Resource = "arn:aws:dynamodb:${var.aws_region}:${data.aws_caller_identity.current.account_id}:table/terraform-state-lock"
      },
      {
        # The foundation state's digest item. A wrong digest makes OpenTofu refuse to read the
        # state, and a rerun does not repair it. The lock item stays writable: the deploy role
        # takes the lock when it plans the foundation root.
        Sid    = "NoChangesToFoundationStateDigest"
        Effect = "Deny"
        Action = [
          "dynamodb:BatchWriteItem",
          "dynamodb:DeleteItem",
          "dynamodb:PutItem",
          "dynamodb:UpdateItem",
        ]
        Resource = "arn:aws:dynamodb:${var.aws_region}:${data.aws_caller_identity.current.account_id}:table/terraform-state-lock"
        Condition = {
          "ForAnyValue:StringLike" = {
            "dynamodb:LeadingKeys" = ["open-jii-terraform-state-${var.environment}/foundation/*-md5"]
          }
        }
      },
    ]
  })
}
