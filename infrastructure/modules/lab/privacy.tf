locals {
  privacy_manifest_bucket  = "${local.name}-privacy-manifests-${var.platform.account}"
  privacy_manifest_arn     = "arn:aws:s3:::${local.privacy_manifest_bucket}"
  privacy_manifest_objects = "${local.privacy_manifest_arn}/manifests/*"
  privacy_owner_role       = aws_iam_role.offline["task"].arn
  privacy_root             = "arn:aws:iam::${var.platform.account}:root"
  privacy_s3_context = {
    StringEquals = { "kms:ViaService" = "s3.${var.platform.region}.amazonaws.com", "kms:CallerAccount" = var.platform.account }
    ArnLike      = { "kms:EncryptionContext:aws:s3:arn" = local.privacy_manifest_objects }
  }
  manifest_env = {
    PRIVACY_MANIFEST_BUCKET        = local.privacy_manifest_bucket
    PRIVACY_MANIFEST_PREFIX        = "manifests/"
    PRIVACY_MANIFEST_REGION        = var.platform.region
    PRIVACY_MANIFEST_OWNER_ACCOUNT = var.platform.account
    PRIVACY_MANIFEST_KMS_KEY_ARN   = aws_kms_key.privacy_manifests.arn
  }
}

resource "aws_kms_key" "privacy_manifests" {
  description             = "Lab owner privacy manifests"
  enable_key_rotation     = true
  deletion_window_in_days = 30
  tags                    = local.tags
  policy = jsonencode({ Version = "2012-10-17", Statement = concat([
    { Sid = "Administration", Effect = "Allow", Principal = { AWS = local.privacy_root },
    Action = ["kms:Describe*", "kms:Get*", "kms:List*", "kms:PutKeyPolicy", "kms:Enable*", "kms:Update*", "kms:TagResource", "kms:UntagResource", "kms:CreateAlias"], Resource = "*" },
    { Sid = "OwnerRead", Effect = "Allow", Principal = { AWS = local.privacy_owner_role }, Action = "kms:Decrypt", Resource = "*", Condition = local.privacy_s3_context }
    ], var.privacy_uploader_arn == null ? [] : [
    { Sid = "HumanUpload", Effect = "Allow", Principal = { AWS = var.privacy_uploader_arn }, Action = ["kms:GenerateDataKey", "kms:Encrypt"], Resource = "*", Condition = local.privacy_s3_context }
  ]) })
  lifecycle { prevent_destroy = true }
}

resource "aws_iam_role_policy" "manifest" {
  role = aws_iam_role.offline["task"].name
  policy = jsonencode({ Version = "2012-10-17", Statement = [
    { Effect = "Allow", Action = ["s3:GetObject", "s3:GetObjectVersion"], Resource = local.privacy_manifest_objects },
    { Effect = "Allow", Action = "kms:Decrypt", Resource = aws_kms_key.privacy_manifests.arn, Condition = local.privacy_s3_context }
  ] })
}

resource "aws_s3_bucket" "privacy_manifests" {
  bucket        = local.privacy_manifest_bucket
  force_destroy = false
  tags          = local.tags
  lifecycle { prevent_destroy = true }
}
resource "aws_s3_bucket_versioning" "privacy_manifests" {
  bucket = aws_s3_bucket.privacy_manifests.id
  versioning_configuration { status = "Enabled" }
}
resource "aws_s3_bucket_ownership_controls" "privacy_manifests" {
  bucket = aws_s3_bucket.privacy_manifests.id
  rule { object_ownership = "BucketOwnerEnforced" }
}
resource "aws_s3_bucket_public_access_block" "privacy_manifests" {
  bucket                  = aws_s3_bucket.privacy_manifests.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}
resource "aws_s3_bucket_server_side_encryption_configuration" "privacy_manifests" {
  bucket = aws_s3_bucket.privacy_manifests.id
  rule {
    # Object ARN context preserves the prefix restriction. Bucket keys would
    # replace it with the bucket ARN and must remain disabled.
    bucket_key_enabled = false
    apply_server_side_encryption_by_default {
      sse_algorithm     = "aws:kms"
      kms_master_key_id = aws_kms_key.privacy_manifests.arn
    }
  }
}
resource "aws_s3_bucket_policy" "privacy_manifests" {
  bucket = aws_s3_bucket.privacy_manifests.id
  policy = jsonencode({ Version = "2012-10-17", Statement = concat(var.privacy_uploader_arn == null ? [] : [
    { Sid = "HumanIngressOnly", Effect = "Allow", Principal = { AWS = var.privacy_uploader_arn }, Action = "s3:PutObject", Resource = local.privacy_manifest_objects }
    ], [
    { Sid = "TLSOnly", Effect = "Deny", Principal = "*", Action = "s3:*", Resource = [local.privacy_manifest_arn, "${local.privacy_manifest_arn}/*"], Condition = { Bool = { "aws:SecureTransport" = "false" } } },
    { Sid = "OwnerReadOnly", Effect = "Allow", Principal = { AWS = local.privacy_root }, Action = ["s3:GetObject", "s3:GetObjectVersion"], Resource = local.privacy_manifest_objects, Condition = { ArnEquals = { "aws:PrincipalArn" = local.privacy_owner_role } } },
    { Sid = "DenyOtherPrincipals", Effect = "Deny", Principal = "*", Action = "s3:*", Resource = "${local.privacy_manifest_arn}/*", Condition = { ArnNotEquals = { "aws:PrincipalArn" = compact([var.privacy_uploader_arn, local.privacy_owner_role, local.privacy_root]) } } },
    { Sid = "DenyOtherWriters", Effect = "Deny", Principal = "*", Action = "s3:PutObject", Resource = local.privacy_manifest_objects, Condition = { ArnNotEquals = { "aws:PrincipalArn" = compact([var.privacy_uploader_arn, local.privacy_root]) } } },
    { Sid = "DenyOtherReaders", Effect = "Deny", Principal = "*", Action = ["s3:GetObject", "s3:GetObjectVersion"], Resource = local.privacy_manifest_objects, Condition = { ArnNotEquals = { "aws:PrincipalArn" = [local.privacy_owner_role, local.privacy_root] } } },
    { Sid = "DenyDeletion", Effect = "Deny", Principal = "*", Action = ["s3:DeleteObject", "s3:DeleteObjectVersion"], Resource = "${local.privacy_manifest_arn}/*", Condition = { ArnNotEquals = { "aws:PrincipalArn" = local.privacy_root } } },
    { Sid = "DenyOtherOwnerActions", Effect = "Deny", Principal = "*", NotAction = ["s3:GetObject", "s3:GetObjectVersion"], Resource = local.privacy_manifest_objects, Condition = { ArnEquals = { "aws:PrincipalArn" = local.privacy_owner_role } } },
    { Sid = "DenyUnencryptedPut", Effect = "Deny", Principal = "*", Action = "s3:PutObject", Resource = local.privacy_manifest_objects, Condition = { StringNotEquals = { "s3:x-amz-server-side-encryption" = "aws:kms" } } },
    { Sid = "DenyOtherKeyPut", Effect = "Deny", Principal = "*", Action = "s3:PutObject", Resource = local.privacy_manifest_objects, Condition = { StringNotEquals = { "s3:x-amz-server-side-encryption-aws-kms-key-id" = aws_kms_key.privacy_manifests.arn } } }
  ]) })
}
