import { Injectable, Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";

import { ErrorCodes } from "../../../../utils/error-codes";
import { AwsConfig, awsConfigSchema } from "./config.types";

@Injectable()
export class AwsConfigService {
  private readonly logger = new Logger(AwsConfigService.name);
  private readonly config: AwsConfig;

  constructor(private readonly configService: ConfigService) {
    this.config = this.loadConfig();
    this.validateConfig();
    this.warnWhenLocalEndpointSet(
      "Calibration sandbox invokes go to a local endpoint",
      this.config.lambda.calibrationSandboxEndpoint,
    );
    this.warnWhenLocalEndpointSet(
      "Device job calls go to a local endpoint",
      this.config.iotJobsEndpoint,
    );
    this.warnWhenLocalEndpointSet(
      "Firmware store writes go to a local endpoint",
      this.config.s3.firmwareStoreEndpoint,
    );
  }

  // A local endpoint in a deployed environment would send every calibration, job
  // or firmware image to the wrong place, so its presence is loud from the first
  // log line.
  private warnWhenLocalEndpointSet(msg: string, endpoint: string): void {
    if (endpoint) {
      this.logger.warn({ msg, operation: "loadConfig", endpoint });
    }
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
      iotJobsPolicyName: this.configService.getOrThrow<string>("aws.iot.jobsPolicyName"),
      iotJobsPresignRoleArn: this.configService.getOrThrow<string>("aws.iot.jobsPresignRoleArn"),
      iotJobsEndpoint: this.configService.get<string>("aws.iot.jobsEndpoint") ?? "",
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
        firmwareBucketName: this.configService.getOrThrow<string>("aws.s3.firmwareBucketName"),
        firmwareStoreEndpoint: this.configService.get<string>("aws.s3.firmwareStoreEndpoint") ?? "",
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

  /** Role AWS IoT assumes to turn a job document's image address into a short-lived link. */
  get iotJobsPresignRoleArn(): string {
    return this.config.iotJobsPresignRoleArn;
  }

  /** Empty unless a local stand-in for AWS IoT Jobs is configured. */
  get iotJobsEndpoint(): string {
    return this.config.iotJobsEndpoint;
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
}
