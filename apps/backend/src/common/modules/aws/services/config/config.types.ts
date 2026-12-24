import { z } from "zod";

export interface AwsConfig {
  region: string;
  placeIndexName: string;
  cognitoIdentityPoolId: string;
  cognitoDeveloperProviderName: string;
  iotPolicyNames: string[];
  iotJobsPolicyName: string;
  iotJobsPresignRoleArn: string;
  iotJobsEndpoint: string;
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
    firmwareBucketName: string;
    firmwareStoreEndpoint: string;
  };
}

// Set only for a local container; empty means AWS.
const zLocalEndpoint = z.union([z.literal(""), z.string().url()]);

export const awsConfigSchema = z.object({
  region: z.string().min(1),
  placeIndexName: z.string().min(1),
  cognitoIdentityPoolId: z.string().min(1),
  cognitoDeveloperProviderName: z.string().min(1),
  iotPolicyNames: z.array(z.string().min(1)).min(1),
  iotJobsPolicyName: z.string().min(1),
  iotJobsPresignRoleArn: z.string().min(1),
  iotJobsEndpoint: zLocalEndpoint,
  deviceThingTypeName: z.string().min(1),
  deviceThingGroupName: z.string().min(1),
  lambda: z.object({
    macroSandboxPythonFunctionName: z.string().min(1),
    macroSandboxJavascriptFunctionName: z.string().min(1),
    macroSandboxRFunctionName: z.string().min(1),
    calibrationSandboxFunctionName: z.string().min(1),
    calibrationSandboxEndpoint: zLocalEndpoint,
  }),
  s3: z.object({
    iotArchiveBucketName: z.string().min(1),
    largeIotBucketName: z.string().min(1),
    dataExportsBucketName: z.string().min(1),
    firmwareBucketName: z.string().min(1),
    firmwareStoreEndpoint: zLocalEndpoint,
  }),
});
