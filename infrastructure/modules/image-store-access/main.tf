# Lets the backend ECS task role store and delete uploaded images, and drop a
# deleted image from the CDN's cache. ListBucket shows it the file names, which
# is how it finds every image of one owner. It cannot read a file: images are
# only read through the CDN
resource "aws_iam_policy" "backend_write" {
  name = "open_jii_${var.environment}_backend_images_write"

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect   = "Allow"
        Action   = ["s3:PutObject", "s3:DeleteObject"]
        Resource = "${var.bucket_arn}/*"
      },
      {
        Effect   = "Allow"
        Action   = ["s3:ListBucket"]
        Resource = var.bucket_arn
      },
      {
        Effect   = "Allow"
        Action   = ["cloudfront:CreateInvalidation"]
        Resource = var.distribution_arn
      }
    ]
  })
}
