import { Injectable, Logger } from "@nestjs/common";

import type { ExperimentPlaceSearchResult } from "@repo/api/domains/experiment/locations/experiment-locations.schema";

import type {
  SearchPlacesRequest,
  GeocodeLocationRequest,
  GeocodeResult,
} from "../../../experiments/core/ports/aws.port";
import type { AwsPort as HealthAwsPort } from "../../../health/core/ports/aws.port";
import type { AwsPort as IotAwsPort } from "../../../iot/core/ports/aws.port";
import type { LambdaPort } from "../../../macros/core/ports/lambda.port";
import type { MetricsPort as NotificationMetricsPort } from "../../../notifications/core/ports/metrics.port";
import { ErrorCodes } from "../../utils/error-codes";
import type { Result } from "../../utils/fp-utils";
import { success, failure, AppError } from "../../utils/fp-utils";
import { AwsCloudWatchService } from "./services/cloudwatch/cloudwatch.service";
import type { MetricPoint } from "./services/cloudwatch/cloudwatch.types";
import { CognitoService } from "./services/cognito/cognito.service";
import type { IotCredentials } from "./services/cognito/cognito.types";
import { AwsConfigService } from "./services/config/config.service";
import { AwsIotService } from "./services/iot/iot.service";
import type {
  CreateThingInput,
  CreatedThing,
  CertificateResult,
  CertificateStatus,
  CreateDeviceJobInput,
  DeviceJob,
  DeviceJobExecution,
  DeviceJobExecutionReport,
  ThingConnectivity,
} from "./services/iot/iot.types";
import { AwsLambdaService } from "./services/lambda/lambda.service";
import type { InvokeLambdaResponse } from "./services/lambda/lambda.types";
import { AwsLocationService } from "./services/location/location.service";
import { AwsRdsService } from "./services/rds/rds.service";
import { AwsS3Service } from "./services/s3/s3.service";
import type {
  FirmwareImage,
  IotUploadUrl,
  SignedDownloadUrl,
  StoredFirmwareImage,
} from "./services/s3/s3.types";

@Injectable()
export class AwsAdapter implements IotAwsPort, LambdaPort, HealthAwsPort, NotificationMetricsPort {
  private readonly logger = new Logger(AwsAdapter.name);

  constructor(
    private readonly awsLocationService: AwsLocationService,
    private readonly cognitoService: CognitoService,
    private readonly awsLambdaService: AwsLambdaService,
    private readonly awsConfigService: AwsConfigService,
    private readonly awsS3Service: AwsS3Service,
    private readonly awsIotService: AwsIotService,
    private readonly awsCloudWatchService: AwsCloudWatchService,
    private readonly awsRdsService: AwsRdsService,
  ) {}

  /**
   * Search for places using text query
   */
  async searchPlaces(request: SearchPlacesRequest): Promise<Result<ExperimentPlaceSearchResult[]>> {
    this.logger.log({
      msg: "Searching places",
      operation: "searchPlaces",
      query: request.query,
    });

    try {
      const results = await this.awsLocationService.searchPlaces(request);

      this.logger.debug({
        msg: "Place search completed",
        operation: "searchPlaces",
        resultsCount: results.length,
      });

      return success(results);
    } catch (error) {
      this.logger.error({
        msg: "Place search failed",
        errorCode: ErrorCodes.AWS_LOCATION_FAILED,
        operation: "searchPlaces",
        query: request.query,
        error,
      });

      if (error instanceof Error) {
        return failure(AppError.badRequest(`Place search failed: ${error.message}`));
      }

      return failure(AppError.badRequest("Unknown error occurred during place search"));
    }
  }

  /**
   * Reverse geocode coordinates to get place information
   */
  async geocodeLocation(request: GeocodeLocationRequest): Promise<Result<GeocodeResult[]>> {
    this.logger.log({
      msg: "Geocoding location",
      operation: "geocodeLocation",
      latitude: request.latitude,
      longitude: request.longitude,
    });

    try {
      const results = await this.awsLocationService.geocodeLocation(request);

      this.logger.debug(
        `Geocoding completed: lat=${request.latitude}, lon=${request.longitude}, results=${results.length}`,
      );

      return success(results);
    } catch (error) {
      this.logger.error(
        `Geocoding failed for coordinates: lat=${request.latitude}, lon=${request.longitude}`,
        error,
      );

      if (error instanceof Error) {
        return failure(AppError.badRequest(`Geocoding failed: ${error.message}`));
      }

      return failure(AppError.badRequest("Unknown error occurred during geocoding"));
    }
  }

  /**
   * Get temporary AWS credentials for an authenticated user to access IoT Core.
   *
   * Orchestrates two Cognito operations:
   * 1. Obtain an OpenID token for the developer-authenticated identity
   * 2. Exchange the token for temporary AWS credentials
   *
   * @param userId - The authenticated user's ID from Better Auth session
   * @returns Temporary AWS credentials (AccessKeyId, SecretKey, SessionToken, Expiration)
   */
  async getIotCredentials(userId: string): Promise<Result<IotCredentials>> {
    const tokenResult = await this.cognitoService.getOpenIdToken(userId);

    if (tokenResult.isFailure()) {
      return failure(tokenResult.error);
    }

    const { identityId, token } = tokenResult.value;

    const attachResult = await this.cognitoService.attachIotPolicy(identityId);

    if (attachResult.isFailure()) {
      return failure(attachResult.error);
    }

    const credentialsResult = await this.cognitoService.getCredentialsForIdentity(
      identityId,
      token,
    );

    if (credentialsResult.isFailure()) {
      return failure(credentialsResult.error);
    }

    return credentialsResult;
  }

  async getIotUploadUrl(experimentId: string): Promise<Result<IotUploadUrl>> {
    return this.awsS3Service.getIotUploadUrl(experimentId);
  }

  async getExportDownloadUrl(key: string, fileName: string): Promise<Result<SignedDownloadUrl>> {
    return this.awsS3Service.getExportDownloadUrl(key, fileName);
  }

  async readExportObject(key: string): Promise<Result<string | null>> {
    return this.awsS3Service.readExportObject(key);
  }

  /**
   * The caller's Cognito identity id, resolved through the same
   * developer-identity path the credentials flow uses. This is the principal a
   * mobile device's Thing is bound to.
   */
  async getCognitoIdentityId(userId: string): Promise<Result<string>> {
    const tokenResult = await this.cognitoService.getOpenIdToken(userId);
    if (tokenResult.isFailure()) {
      return failure(tokenResult.error);
    }

    return success(tokenResult.value.identityId);
  }

  async listThingPrincipals(thingName: string): Promise<Result<string[]>> {
    return this.awsIotService.listThingPrincipals(thingName);
  }

  /**
   * Register an AWS IoT Thing for a device (no certificate attached).
   */
  async createThing(input: CreateThingInput): Promise<Result<CreatedThing>> {
    return this.awsIotService.createThing(input);
  }

  async deleteThing(thingName: string): Promise<Result<void>> {
    return this.awsIotService.deleteThing(thingName);
  }

  /**
   * Issue a new X.509 keypair + certificate (active). The PEM and private key
   * are returned once and never persisted.
   */
  async createDeviceCertificate(): Promise<Result<CertificateResult>> {
    return this.awsIotService.createKeysAndCertificate();
  }

  async attachThingPrincipal(thingName: string, principal: string): Promise<Result<void>> {
    return this.awsIotService.attachThingPrincipal(thingName, principal);
  }

  async detachThingPrincipal(thingName: string, principal: string): Promise<Result<void>> {
    return this.awsIotService.detachThingPrincipal(thingName, principal);
  }

  /**
   * Attach every configured device policy to the certificate. One policy per
   * ingest channel, so a device cert carries all of them.
   */
  async attachDevicePolicies(certificateArn: string): Promise<Result<void>> {
    for (const policyName of this.awsConfigService.iotPolicyNames) {
      const result = await this.awsIotService.attachPolicy(policyName, certificateArn);
      if (result.isFailure()) {
        return result;
      }
    }
    return this.attachJobsPolicy(certificateArn);
  }

  async attachJobsPolicy(certificateArn: string): Promise<Result<void>> {
    return this.awsIotService.attachPolicy(this.awsConfigService.iotJobsPolicyName, certificateArn);
  }

  /** The ARN of every certificate that carries the jobs policy. */
  async listJobsPolicyTargets(): Promise<Result<string[]>> {
    return this.awsIotService.listPolicyTargets(this.awsConfigService.iotJobsPolicyName);
  }

  async setCertificateStatus(
    certificateId: string,
    status: CertificateStatus,
  ): Promise<Result<void>> {
    return this.awsIotService.updateCertificateStatus(certificateId, status);
  }

  async createJob(input: CreateDeviceJobInput): Promise<Result<void>> {
    return this.awsIotService.createJob(input);
  }

  async describeJob(jobId: string): Promise<Result<DeviceJob>> {
    return this.awsIotService.describeJob(jobId);
  }

  async getJobDocument(jobId: string): Promise<Result<string>> {
    return this.awsIotService.getJobDocument(jobId);
  }

  async listJobExecutions(jobId: string): Promise<Result<DeviceJobExecution[]>> {
    return this.awsIotService.listJobExecutions(jobId);
  }

  async describeJobExecution(
    jobId: string,
    thingName: string,
  ): Promise<Result<DeviceJobExecutionReport>> {
    return this.awsIotService.describeJobExecution(jobId, thingName);
  }

  async cancelJob(jobId: string, comment: string): Promise<Result<void>> {
    return this.awsIotService.cancelJob(jobId, comment);
  }

  async cancelJobExecution(jobId: string, thingName: string): Promise<Result<void>> {
    return this.awsIotService.cancelJobExecution(jobId, thingName);
  }

  async putFirmwareImage(image: FirmwareImage): Promise<Result<StoredFirmwareImage>> {
    return this.awsS3Service.putFirmwareImage(image);
  }

  /**
   * The account's MQTT broker host, resolved from AWS rather than baked in at
   * build time, so a device is always onboarded against the live endpoint.
   */
  async getIotDataEndpoint(): Promise<Result<string>> {
    return this.awsIotService.describeDataEndpoint();
  }

  /**
   * Live broker connectivity per thing from the fleet index. Callers treat a
   * failure as "connectivity unknown", never as a failed request.
   */
  async searchThingsConnectivity(
    thingNames: string[],
  ): Promise<Result<Map<string, ThingConnectivity>>> {
    return this.awsIotService.searchThingsConnectivity(thingNames);
  }

  /**
   * Invoke a Lambda function and return the result
   */
  async invokeLambda<TResponse = Record<string, unknown>>(
    functionName: string,
    payload: object,
    endpoint?: string,
  ): Promise<Result<InvokeLambdaResponse<TResponse>>> {
    return this.awsLambdaService.invoke<TResponse>({
      functionName,
      payload,
      ...(endpoint ? { endpoint } : {}),
    });
  }

  getCalibrationSandboxFunctionName(): string {
    return this.awsConfigService.lambdaConfig.calibrationSandboxFunctionName;
  }

  /** Empty unless a local container is configured, which sends the invoke there instead of to AWS. */
  getCalibrationSandboxEndpoint(): string | undefined {
    return this.awsConfigService.lambdaConfig.calibrationSandboxEndpoint || undefined;
  }

  /**
   * Resolve the Lambda function name for a given macro language
   */
  getFunctionNameForLanguage(language: "python" | "r" | "javascript"): string {
    const config = this.awsConfigService.lambdaConfig;

    const functionNameMap: Record<string, string> = {
      python: config.macroSandboxPythonFunctionName,
      javascript: config.macroSandboxJavascriptFunctionName,
      r: config.macroSandboxRFunctionName,
    };

    const functionName = functionNameMap[language];
    if (!functionName) {
      throw new Error(`No Lambda function configured for language: ${language}`);
    }

    return functionName;
  }

  latestDatabaseCapacity(clusterIdentifier: string): Promise<Result<number | null>> {
    return this.awsCloudWatchService.latestDatabaseCapacity(clusterIdentifier);
  }

  databaseClusterStatus(clusterIdentifier: string): Promise<Result<string>> {
    return this.awsRdsService.clusterStatus(clusterIdentifier);
  }

  probeIotEndpoint(): Promise<Result<void>> {
    return this.awsIotService.probeDataEndpoint();
  }

  publishMetrics(namespace: string, points: MetricPoint[]): Promise<Result<void>> {
    return this.awsCloudWatchService.publish(namespace, points);
  }
}
