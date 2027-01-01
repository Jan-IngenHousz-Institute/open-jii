import type { IotCredentials } from "../../../common/modules/aws/services/cognito/cognito.types";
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
} from "../../../common/modules/aws/services/iot/iot.types";
import type { InvokeLambdaResponse } from "../../../common/modules/aws/services/lambda/lambda.types";
import type {
  FirmwareImage,
  IotUploadUrl,
  StoredFirmwareImage,
} from "../../../common/modules/aws/services/s3/s3.types";
import type { Result } from "../../../common/utils/fp-utils";

export type {
  IotCredentials,
  IotUploadUrl,
  CreateThingInput,
  CreatedThing,
  CertificateResult,
  CertificateStatus,
  CreateDeviceJobInput,
  DeviceJob,
  DeviceJobExecution,
  DeviceJobExecutionReport,
  FirmwareImage,
  StoredFirmwareImage,
  ThingConnectivity,
};

/**
 * Injection token for the AWS port
 */
export const AWS_PORT = Symbol("AWS_PORT");

/**
 * Port interface for AWS operations in the IoT domain
 */
export interface AwsPort {
  getIotCredentials(userId: string): Promise<Result<IotCredentials>>;
  getIotUploadUrl(experimentId: string): Promise<Result<IotUploadUrl>>;
  createThing(input: CreateThingInput): Promise<Result<CreatedThing>>;
  deleteThing(thingName: string): Promise<Result<void>>;
  createDeviceCertificate(): Promise<Result<CertificateResult>>;
  attachThingPrincipal(thingName: string, principal: string): Promise<Result<void>>;
  detachThingPrincipal(thingName: string, principal: string): Promise<Result<void>>;
  listThingPrincipals(thingName: string): Promise<Result<string[]>>;
  attachDevicePolicies(certificateArn: string): Promise<Result<void>>;
  attachJobsPolicy(certificateArn: string): Promise<Result<void>>;
  /** The ARN of every certificate that carries the jobs policy. */
  listJobsPolicyTargets(): Promise<Result<string[]>>;
  setCertificateStatus(certificateId: string, status: CertificateStatus): Promise<Result<void>>;
  getIotDataEndpoint(): Promise<Result<string>>;
  getCognitoIdentityId(userId: string): Promise<Result<string>>;
  searchThingsConnectivity(thingNames: string[]): Promise<Result<Map<string, ThingConnectivity>>>;

  /**
   * Fails with AWS_IOT_JOB_ALREADY_EXISTS when the job id is taken, whoever created that job, and with
   * AWS_IOT_THING_NOT_FOUND when AWS has no thing for one of the targets. Nobody gets a job then.
   */
  createJob(input: CreateDeviceJobInput): Promise<Result<void>>;
  // Reading or cancelling a job or an execution AWS does not have fails with AWS_IOT_JOB_NOT_FOUND.
  describeJob(jobId: string): Promise<Result<DeviceJob>>;
  /** The document as it was sent, before AWS fills in anything it refers to. */
  getJobDocument(jobId: string): Promise<Result<string>>;
  listJobExecutions(jobId: string): Promise<Result<DeviceJobExecution[]>>;
  describeJobExecution(jobId: string, thingName: string): Promise<Result<DeviceJobExecutionReport>>;
  /**
   * Cancels what is still queued. A device that already started is left to finish, and a queued one
   * can still start for a short while, because AWS cancels its execution some seconds later.
   */
  cancelJob(jobId: string, comment: string): Promise<Result<void>>;
  /**
   * Fails with AWS_IOT_JOB_STATE_CONFLICT for an execution that already started, which is left to
   * finish, and for one that has ended.
   */
  cancelJobExecution(jobId: string, thingName: string): Promise<Result<void>>;
  /** S3 refuses the write when the bytes do not match the digest in the image's address. */
  putFirmwareImage(image: FirmwareImage): Promise<Result<StoredFirmwareImage>>;

  getCalibrationSandboxFunctionName(): string;
  /** Undefined unless a local container is configured, which sends the invoke there instead of to AWS. */
  getCalibrationSandboxEndpoint(): string | undefined;
  invokeLambda<TResponse = Record<string, unknown>>(
    functionName: string,
    payload: object,
    endpoint?: string,
  ): Promise<Result<InvokeLambdaResponse<TResponse>>>;
}
