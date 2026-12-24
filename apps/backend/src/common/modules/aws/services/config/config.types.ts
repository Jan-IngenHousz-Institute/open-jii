import { z } from "zod";

export interface AwsConfig {
  region: string;
  placeIndexName: string;
  cognitoIdentityPoolId: string;
  cognitoDeveloperProviderName: string;
  iotPolicyNames: string[];
  iotJobsPolicyName: string;
  deviceThingTypeName: string;
  deviceThingGroupName: string;
  lambda: {
    macroSandboxPythonFunctionName: string;
    macroSandboxJavascriptFunctionName: string;
    macroSandboxRFunctionName: string;
    calibrationSandboxFunctionName: string;
    calibrationSandboxEndpoint: string;
  };
  s3: {
    iotArchiveBucketName: string;
    largeIotBucketName: string;
    dataExportsBucketName: string;
  };
  images: ImagesConfig;
}

/** An empty string is an unset setting. Without a bucket the image store is off. */
export interface ImagesConfig {
  bucketName: string;
  baseUrl: string;
  cloudfrontDistributionId: string;
  endpoint: string;
  selfCheckEnabled: boolean;
}

const zOptionalHttpUrl = z.union([z.literal(""), z.url({ protocol: /^https?$/ })]);

export const awsConfigSchema = z.object({
  region: z.string().min(1),
  placeIndexName: z.string().min(1),
  cognitoIdentityPoolId: z.string().min(1),
  cognitoDeveloperProviderName: z.string().min(1),
  iotPolicyNames: z.array(z.string().min(1)).min(1),
  // Empty until the Jobs policy is applied in an environment; the attach is
  // skipped rather than failing credential issuance.
  iotJobsPolicyName: z.string(),
  deviceThingTypeName: z.string().min(1),
  deviceThingGroupName: z.string().min(1),
  lambda: z.object({
    macroSandboxPythonFunctionName: z.string().min(1),
    macroSandboxJavascriptFunctionName: z.string().min(1),
    macroSandboxRFunctionName: z.string().min(1),
    calibrationSandboxFunctionName: z.string().min(1),
    // Set only for a local container; empty means the deployed function.
    calibrationSandboxEndpoint: z.union([z.literal(""), z.string().url()]),
  }),
  s3: z.object({
    iotArchiveBucketName: z.string().min(1),
    largeIotBucketName: z.string().min(1),
    dataExportsBucketName: z.string().min(1),
  }),
  images: z
    .object({
      bucketName: z.string(),
      baseUrl: zOptionalHttpUrl,
      cloudfrontDistributionId: z.string(),
      // Set only for a local container; empty means AWS.
      endpoint: zOptionalHttpUrl,
      selfCheckEnabled: z.boolean(),
    })
    .refine((images) => images.bucketName !== "" || images.baseUrl === "", {
      message: "AWS_IMAGES_BUCKET_NAME is missing while IMAGES_BASE_URL is set",
    })
    .refine((images) => images.baseUrl !== "" || images.bucketName === "", {
      message: "IMAGES_BASE_URL is missing while AWS_IMAGES_BUCKET_NAME is set",
    }),
});
