import { Injectable, Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";

import { ErrorCodes } from "../../../../utils/error-codes";
import { AwsConfig, ImagesConfig, awsConfigSchema } from "./config.types";

@Injectable()
export class AwsConfigService {
  private readonly logger = new Logger(AwsConfigService.name);
  private readonly config: AwsConfig;

  constructor(private readonly configService: ConfigService) {
    this.config = this.loadConfig();
    this.validateConfig();
    this.warnWhenLocalEndpointSet();
    this.warnWhenImageStoreOff();
    this.warnWhenDeletesCannotClearCdn();
  }

  // A local endpoint in a deployed environment would send every calibration or
  // image to the wrong place, so its presence is loud from the first log line.
  private warnWhenLocalEndpointSet(): void {
    const endpoint = this.config.lambda.calibrationSandboxEndpoint;
    if (endpoint) {
      this.logger.warn({
        msg: "Calibration sandbox invokes go to a local endpoint",
        operation: "loadConfig",
        endpoint,
      });
    }

    const imagesEndpoint = this.config.images.endpoint;
    if (imagesEndpoint) {
      this.logger.warn({
        msg: "Uploaded images go to a local endpoint",
        operation: "loadConfig",
        endpoint: imagesEndpoint,
      });
    }
  }

  private warnWhenImageStoreOff(): void {
    if (this.config.images.bucketName === "") {
      this.logger.warn({
        msg: "The image store is off: AWS_IMAGES_BUCKET_NAME and IMAGES_BASE_URL are not set",
        operation: "loadConfig",
      });
    }
  }

  private warnWhenDeletesCannotClearCdn(): void {
    const { bucketName, endpoint, cloudfrontDistributionId } = this.config.images;
    if (bucketName !== "" && endpoint === "" && cloudfrontDistributionId === "") {
      this.logger.warn({
        msg: "Deleted images are not cleared from the CDN: AWS_IMAGES_CLOUDFRONT_DISTRIBUTION_ID is not set",
        operation: "loadConfig",
      });
    }
  }

  /** Read with get(), so a task definition without the setting still boots. */
  private readOptional(key: string): string {
    return (this.configService.get<string>(key) ?? "").trim();
  }

  /**
   * Loads AWS configuration from environment variables
   */
  private loadConfig(): AwsConfig {
    this.logger.debug({
      msg: "Loading AWS configuration",
      operation: "loadConfig",
    });
    return {
      region: this.configService.getOrThrow<string>("aws.region"),
      placeIndexName: this.configService.getOrThrow<string>("aws.location.placeIndexName"),
      cognitoIdentityPoolId: this.configService.getOrThrow<string>("aws.cognito.identityPoolId"),
      cognitoDeveloperProviderName: this.configService.getOrThrow<string>(
        "aws.cognito.developerProviderName",
      ),
      // get() (not getOrThrow): a missing value parses to [] and is rejected by the schema below.
      iotPolicyNames: (this.configService.get<string>("aws.iot.policyNames") ?? "")
        .split(",")
        .map((name) => name.trim())
        .filter(Boolean),
      iotJobsPolicyName: (this.configService.get<string>("aws.iot.jobsPolicyName") ?? "").trim(),
      deviceThingTypeName: this.configService.getOrThrow<string>("aws.iot.deviceThingTypeName"),
      deviceThingGroupName: this.configService.getOrThrow<string>("aws.iot.deviceThingGroupName"),
      lambda: {
        macroSandboxPythonFunctionName: this.configService.getOrThrow<string>(
          "aws.lambda.macroSandboxPythonFunctionName",
        ),
        macroSandboxJavascriptFunctionName: this.configService.getOrThrow<string>(
          "aws.lambda.macroSandboxJavascriptFunctionName",
        ),
        macroSandboxRFunctionName: this.configService.getOrThrow<string>(
          "aws.lambda.macroSandboxRFunctionName",
        ),
        calibrationSandboxFunctionName: this.configService.getOrThrow<string>(
          "aws.lambda.calibrationSandboxFunctionName",
        ),
        // Unset means the deployed function; a task definition never injects this, and
        // a read that threw on its absence took every AWS backend down at boot.
        calibrationSandboxEndpoint:
          this.configService.get<string>("aws.lambda.calibrationSandboxEndpoint") ?? "",
      },
      s3: {
        iotArchiveBucketName: this.configService.getOrThrow<string>("aws.s3.iotArchiveBucketName"),
        largeIotBucketName: this.configService.getOrThrow<string>("aws.s3.largeIotBucketName"),
        dataExportsBucketName: this.configService.getOrThrow<string>(
          "aws.s3.dataExportsBucketName",
        ),
      },
      images: {
        bucketName: this.readOptional("aws.images.bucketName"),
        baseUrl: this.readOptional("aws.images.baseUrl").replace(/\/+$/, ""),
        cloudfrontDistributionId: this.readOptional("aws.images.cloudfrontDistributionId"),
        endpoint: this.readOptional("aws.images.endpoint"),
        selfCheckEnabled: this.configService.get<boolean>("aws.images.selfCheckEnabled") ?? false,
      },
    };
  }

  /**
   * Validates the loaded configuration
   */
  private validateConfig(): void {
    try {
      awsConfigSchema.parse(this.config);
      this.logger.debug({
        msg: "AWS configuration validated successfully",
        operation: "validateConfig",
        status: "success",
      });
    } catch (error) {
      this.logger.error({
        msg: "Invalid AWS configuration",
        errorCode: ErrorCodes.AWS_CONFIG_INVALID,
        operation: "validateConfig",
        error,
      });
      throw new Error(
        `AWS configuration validation failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  /**
   * Gets the AWS region
   */
  get region(): string {
    return this.config.region;
  }

  /**
   * Gets the place index name for AWS Location Service
   */
  get placeIndexName(): string {
    return this.config.placeIndexName;
  }

  /**
   * Gets the Cognito Identity Pool ID
   */
  get cognitoIdentityPoolId(): string {
    return this.config.cognitoIdentityPoolId;
  }

  /**
   * Gets the Cognito developer provider name
   */
  get cognitoDeveloperProviderName(): string {
    return this.config.cognitoDeveloperProviderName;
  }

  get iotPolicyNames(): string[] {
    return this.config.iotPolicyNames;
  }

  /**
   * Policy granting a device its own AWS IoT Jobs topics. Attached to device
   * certificates only, never to the Cognito identities that share
   * {@link iotPolicyNames}: phones and browsers run no firmware jobs.
   */
  get iotJobsPolicyName(): string {
    return this.config.iotJobsPolicyName;
  }

  get deviceThingTypeName(): string {
    return this.config.deviceThingTypeName;
  }

  get deviceThingGroupName(): string {
    return this.config.deviceThingGroupName;
  }

  /**
   * Gets the Lambda function name for macro sandbox by language
   */
  get lambdaConfig() {
    return this.config.lambda;
  }

  get s3Config() {
    return this.config.s3;
  }

  get imagesConfig(): ImagesConfig {
    return this.config.images;
  }
}
