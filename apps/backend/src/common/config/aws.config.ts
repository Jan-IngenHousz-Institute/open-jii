import { registerAs } from "@nestjs/config";

/**
 * AWS configuration values from environment variables
 */
export default registerAs("aws", () => ({
  region: process.env.AWS_REGION,
  location: {
    placeIndexName: process.env.AWS_LOCATION_PLACE_INDEX_NAME,
  },
  cognito: {
    identityPoolId: process.env.AWS_COGNITO_IDENTITY_POOL_ID,
    developerProviderName: process.env.AWS_COGNITO_DEVELOPER_PROVIDER_NAME,
  },
  iot: {
    policyNames: process.env.AWS_IOT_POLICY_NAMES,
    jobsPolicyName: process.env.AWS_IOT_JOBS_POLICY_NAME,
    jobsPresignRoleArn: process.env.AWS_IOT_JOBS_PRESIGN_ROLE_ARN,
    jobsEndpoint: process.env.AWS_IOT_JOBS_ENDPOINT,
    deviceThingTypeName: process.env.AWS_IOT_DEVICE_THING_TYPE_NAME,
    deviceThingGroupName: process.env.AWS_IOT_DEVICE_THING_GROUP_NAME,
  },
  lambda: {
    macroSandboxPythonFunctionName: process.env.AWS_LAMBDA_MACRO_SANDBOX_PYTHON_FUNCTION_NAME,
    macroSandboxJavascriptFunctionName:
      process.env.AWS_LAMBDA_MACRO_SANDBOX_JAVASCRIPT_FUNCTION_NAME,
    macroSandboxRFunctionName: process.env.AWS_LAMBDA_MACRO_SANDBOX_R_FUNCTION_NAME,
    calibrationSandboxFunctionName: process.env.AWS_LAMBDA_CALIBRATION_SANDBOX_FUNCTION_NAME,
    calibrationSandboxEndpoint: process.env.AWS_LAMBDA_CALIBRATION_SANDBOX_ENDPOINT,
  },
  s3: {
    iotArchiveBucketName: process.env.AWS_IOT_ARCHIVE_BUCKET_NAME,
    largeIotBucketName: process.env.AWS_IOT_LARGE_PAYLOAD_BUCKET_NAME,
    dataExportsBucketName: process.env.AWS_DATA_EXPORTS_BUCKET_NAME,
    firmwareBucketName: process.env.AWS_FIRMWARE_BUCKET,
    firmwareStoreEndpoint: process.env.AWS_FIRMWARE_STORE_ENDPOINT,
  },
}));
