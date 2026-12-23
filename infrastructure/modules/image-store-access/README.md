# Image Store Access Module

Creates the IAM policy that lets the backend manage uploaded images: store, list and delete objects in the image bucket, and invalidate the CDN's copies of them. The bucket and the distribution come from the [`s3`](../s3) and [`cloudfront`](../cloudfront) modules.

The backend can see the file names in this bucket and cannot read a file. Images are read only through the CDN.

## Usage

```hcl
module "image_store_access" {
  source = "../../modules/image-store-access"

  environment      = var.environment
  bucket_arn       = module.images_s3.bucket_arn
  distribution_arn = module.images_cloudfront.cloudfront_distribution_arn
}
```

Add `backend_write_policy_arn` to the backend's `additional_task_role_policy_arns`.

## Inputs

| Name               | Description                                               | Type     | Default | Required |
| ------------------ | --------------------------------------------------------- | -------- | ------- | -------- |
| `environment`      | Environment name, used in the policy's name               | `string` | —       | yes      |
| `bucket_arn`       | ARN of the bucket that holds uploaded images              | `string` | —       | yes      |
| `distribution_arn` | ARN of the CloudFront distribution that serves the bucket | `string` | —       | yes      |

## Outputs

| Name                       | Description                                          |
| -------------------------- | ---------------------------------------------------- |
| `backend_write_policy_arn` | ARN of the policy to attach to the backend task role |
