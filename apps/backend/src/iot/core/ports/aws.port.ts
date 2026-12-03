import type { IotCredentials } from "../../../common/modules/aws/services/cognito/cognito.types";
import type {
  CreateThingInput,
  CreatedThing,
  DescribedThing,
  CertificateResult,
  CertificateStatus,
  ThingConnectivity,
} from "../../../common/modules/aws/services/iot/iot.types";
import type { InvokeLambdaResponse } from "../../../common/modules/aws/services/lambda/lambda.types";
import type { IotUploadUrl } from "../../../common/modules/aws/services/s3/s3.types";
import type { Result } from "../../../common/utils/fp-utils";

export type {
  IotCredentials,
  IotUploadUrl,
  CreateThingInput,
  CreatedThing,
  DescribedThing,
  CertificateResult,
  CertificateStatus,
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
  createThing(
    input: CreateThingInput,
    beforeGrouping?: () => Promise<void>,
  ): Promise<Result<CreatedThing>>;
  describeThing(thingName: string): Promise<Result<DescribedThing | null>>;
  deleteThing(thingName: string, expectedVersion?: number): Promise<Result<void>>;
  createDeviceCertificate(): Promise<Result<CertificateResult>>;
  attachThingPrincipal(thingName: string, principal: string): Promise<Result<void>>;
  detachThingPrincipal(thingName: string, principal: string): Promise<Result<void>>;
  listThingPrincipals(thingName: string): Promise<Result<string[]>>;
  attachDevicePolicies(certificateArn: string): Promise<Result<void>>;
  setCertificateStatus(certificateId: string, status: CertificateStatus): Promise<Result<void>>;
  getIotDataEndpoint(): Promise<Result<string>>;
  getCognitoIdentityId(userId: string): Promise<Result<string>>;
  searchThingsConnectivity(thingNames: string[]): Promise<Result<Map<string, ThingConnectivity>>>;

  getCalibrationSandboxFunctionName(): string;
  /** Undefined unless a local container is configured, which sends the invoke there instead of to AWS. */
  getCalibrationSandboxEndpoint(): string | undefined;
  invokeLambda<TResponse = Record<string, unknown>>(
    functionName: string,
    payload: object,
    endpoint?: string,
  ): Promise<Result<InvokeLambdaResponse<TResponse>>>;
}
