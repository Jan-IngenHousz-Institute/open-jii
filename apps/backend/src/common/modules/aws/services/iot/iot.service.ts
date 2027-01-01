import {
  IoTClient,
  CreateThingCommand,
  DeleteThingCommand,
  AddThingToThingGroupCommand,
  CreateKeysAndCertificateCommand,
  AttachThingPrincipalCommand,
  DetachThingPrincipalCommand,
  AttachPolicyCommand,
  UpdateCertificateCommand,
  DescribeEndpointCommand,
  ListThingPrincipalsCommand,
  ListTargetsForPolicyCommand,
  SearchIndexCommand,
  CreateJobCommand,
  DescribeJobCommand,
  ListJobExecutionsForJobCommand,
  DescribeJobExecutionCommand,
  CancelJobCommand,
  CancelJobExecutionCommand,
  GetJobDocumentCommand,
  InvalidStateTransitionException,
  IoTServiceException,
  ResourceAlreadyExistsException,
  ResourceNotFoundException,
} from "@aws-sdk/client-iot";
import type { JobExecution, ThingDocument } from "@aws-sdk/client-iot";
import { Injectable } from "@nestjs/common";

import { ErrorCodes } from "../../../../utils/error-codes";
import { AppError, Result, success, tryCatch } from "../../../../utils/fp-utils";
import { AwsConfigService } from "../config/config.service";
import { ConcurrencyLimiter } from "./concurrency-limiter";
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
} from "./iot.types";

// Fleet-index queries allow at most 12 terms and 1000 characters. Batch by
// both limits, keeping a conservative character budget.
const SEARCH_INDEX_MAX_QUERY_CHARS = 900;
const SEARCH_INDEX_MAX_TERMS = 12;
const SEARCH_INDEX_MAX_CONCURRENCY = 4;
const SEARCH_INDEX_BATCH_TIMEOUT_MS = 10_000;
// Thing names are quoted in the query: colons and hyphens are operators in the
// fleet-index syntax, and an unquoted name makes the whole query invalid
// (InvalidQueryException), which would degrade every device to "unknown".
const SEARCH_INDEX_TERM_OVERHEAD = 'thingName:""'.length + " OR ".length;

// The most either listing returns in one page.
const POLICY_TARGETS_PAGE_SIZE = 250;
const JOB_EXECUTIONS_PAGE_SIZE = 250;

// The longest AWS IoT presigns a job's download for.
const JOB_DOWNLOAD_EXPIRY_SECONDS = 3600;

// The SDK waits forever by default. The request limit ends the wait for an answer, the socket
// limit an answer that stops half way. The SDK's retries each get the full time again.
const REQUEST_TIMEOUT_MS = 30_000;
const REQUEST_LIMITS = {
  requestTimeout: REQUEST_TIMEOUT_MS,
  throwOnRequestTimeout: true,
  socketTimeout: REQUEST_TIMEOUT_MS,
};

@Injectable()
export class AwsIotService {
  private readonly iotClient: IoTClient;
  private readonly jobsClient: IoTClient;
  private readonly searchIndexLimiter = new ConcurrencyLimiter(SEARCH_INDEX_MAX_CONCURRENCY);
  private cachedDataEndpoint: string | null = null;

  constructor(private readonly awsConfig: AwsConfigService) {
    this.iotClient = new IoTClient({
      region: this.awsConfig.region,
      requestHandler: REQUEST_LIMITS,
    });
    this.jobsClient = this.createJobsClient();
  }

  // Only job calls can go to a local stand-in: it knows no things or certificates. It gets
  // placeholder credentials, because a real session token must never reach it.
  private createJobsClient(): IoTClient {
    const { region, iotJobsEndpoint: endpoint } = this.awsConfig;

    return endpoint
      ? new IoTClient({
          region,
          requestHandler: REQUEST_LIMITS,
          endpoint,
          credentials: { accessKeyId: "local", secretAccessKey: "local" },
        })
      : new IoTClient({ region, requestHandler: REQUEST_LIMITS });
  }

  async createThing(input: CreateThingInput): Promise<Result<CreatedThing>> {
    return tryCatch(
      async () => {
        const response = await this.iotClient.send(
          new CreateThingCommand({
            thingName: input.thingName,
            thingTypeName: this.awsConfig.deviceThingTypeName,
            attributePayload: { attributes: input.attributes },
          }),
        );

        if (!response.thingName || !response.thingArn) {
          throw AppError.internal(
            "AWS IoT CreateThing returned an incomplete response",
            ErrorCodes.AWS_IOT_CREATE_THING_FAILED,
          );
        }

        await this.iotClient.send(
          new AddThingToThingGroupCommand({
            thingName: response.thingName,
            thingGroupName: this.awsConfig.deviceThingGroupName,
          }),
        );

        return { thingName: response.thingName, thingArn: response.thingArn };
      },
      (error) => this.mapError(error, ErrorCodes.AWS_IOT_CREATE_THING_FAILED),
    );
  }

  async deleteThing(thingName: string): Promise<Result<void>> {
    return tryCatch(
      async () => {
        await this.iotClient.send(new DeleteThingCommand({ thingName }));
      },
      (error) => this.mapError(error, ErrorCodes.AWS_IOT_DELETE_THING_FAILED),
    );
  }

  async createKeysAndCertificate(): Promise<Result<CertificateResult>> {
    return tryCatch(
      async () => {
        const response = await this.iotClient.send(
          new CreateKeysAndCertificateCommand({ setAsActive: true }),
        );

        const { certificateId, certificateArn, certificatePem } = response;
        const publicKey = response.keyPair?.PublicKey;
        const privateKey = response.keyPair?.PrivateKey;

        if (!certificateId || !certificateArn || !certificatePem || !publicKey || !privateKey) {
          throw AppError.internal(
            "AWS IoT CreateKeysAndCertificate returned an incomplete response",
            ErrorCodes.AWS_IOT_CREATE_CERT_FAILED,
          );
        }

        return { certificateId, certificateArn, certificatePem, publicKey, privateKey };
      },
      (error) => this.mapError(error, ErrorCodes.AWS_IOT_CREATE_CERT_FAILED),
    );
  }

  // A principal is a certificate ARN for X.509 devices or a Cognito identity
  // id for mobile devices; the API accepts either.
  async attachThingPrincipal(thingName: string, principal: string): Promise<Result<void>> {
    return tryCatch(
      async () => {
        await this.iotClient.send(new AttachThingPrincipalCommand({ thingName, principal }));
      },
      (error) => this.mapError(error, ErrorCodes.AWS_IOT_ATTACH_PRINCIPAL_FAILED),
    );
  }

  async detachThingPrincipal(thingName: string, principal: string): Promise<Result<void>> {
    return tryCatch(
      async () => {
        await this.iotClient.send(new DetachThingPrincipalCommand({ thingName, principal }));
      },
      (error) => this.mapError(error, ErrorCodes.AWS_IOT_ATTACH_PRINCIPAL_FAILED),
    );
  }

  async listThingPrincipals(thingName: string): Promise<Result<string[]>> {
    return tryCatch(
      async () => {
        const principals: string[] = [];
        let nextToken: string | undefined;

        do {
          const response = await this.iotClient.send(
            new ListThingPrincipalsCommand({ thingName, nextToken }),
          );
          principals.push(...(response.principals ?? []));
          nextToken = response.nextToken;
        } while (nextToken !== undefined);

        return principals;
      },
      (error) => this.mapError(error, ErrorCodes.AWS_IOT_LIST_PRINCIPALS_FAILED),
    );
  }

  async attachPolicy(policyName: string, certificateArn: string): Promise<Result<void>> {
    return tryCatch(
      async () => {
        await this.iotClient.send(new AttachPolicyCommand({ policyName, target: certificateArn }));
      },
      (error) => this.mapError(error, ErrorCodes.AWS_IOT_ATTACH_CERT_POLICY_FAILED),
    );
  }

  /** Every certificate, thing group and Cognito identity the policy is attached to. */
  async listPolicyTargets(policyName: string): Promise<Result<string[]>> {
    return tryCatch(
      async () => {
        const targets: string[] = [];
        let marker: string | undefined;

        do {
          const response = await this.iotClient.send(
            new ListTargetsForPolicyCommand({
              policyName,
              marker,
              pageSize: POLICY_TARGETS_PAGE_SIZE,
            }),
          );
          targets.push(...(response.targets ?? []));
          marker = response.nextMarker;
        } while (marker !== undefined);

        return targets;
      },
      (error) => this.mapError(error, ErrorCodes.AWS_IOT_LIST_POLICY_TARGETS_FAILED),
    );
  }

  /**
   * Fails with AWS_IOT_JOB_ALREADY_EXISTS when the id is taken, whoever created that job, and with
   * AWS_IOT_THING_NOT_FOUND when AWS has no thing for one of the targets. Nobody gets a job then.
   */
  async createJob(input: CreateDeviceJobInput): Promise<Result<void>> {
    return tryCatch(
      async () => {
        await this.jobsClient.send(
          new CreateJobCommand({
            jobId: input.jobId,
            targets: input.targets,
            document: JSON.stringify(input.document),
            description: input.description,
            targetSelection: "SNAPSHOT",
            presignedUrlConfig: {
              roleArn: this.awsConfig.iotJobsPresignRoleArn,
              expiresInSec: JOB_DOWNLOAD_EXPIRY_SECONDS,
            },
            jobExecutionsRolloutConfig: { maximumPerMinute: input.maximumPerMinute },
            abortConfig: {
              criteriaList: [
                {
                  failureType: "FAILED",
                  action: "CANCEL",
                  thresholdPercentage: input.abort.failedPercentage,
                  minNumberOfExecutedThings: input.abort.minimumExecuted,
                },
              ],
            },
            timeoutConfig: { inProgressTimeoutInMinutes: input.inProgressTimeoutMinutes },
          }),
        );
      },
      (error) => this.mapCreateJobError(error),
    );
  }

  async describeJob(jobId: string): Promise<Result<DeviceJob>> {
    return tryCatch(
      async () => {
        const { job } = await this.jobsClient.send(new DescribeJobCommand({ jobId }));

        if (!job?.status) {
          throw AppError.internal(
            "AWS IoT DescribeJob returned an incomplete response",
            ErrorCodes.AWS_IOT_READ_JOB_FAILED,
          );
        }

        return {
          jobId,
          status: job.status,
          description: job.description ?? null,
          targets: job.targets ?? [],
          reasonCode: job.reasonCode ?? null,
          comment: job.comment ?? null,
          createdAt: job.createdAt ?? null,
          completedAt: job.completedAt ?? null,
        };
      },
      (error) => this.mapNamedJobError(error, ErrorCodes.AWS_IOT_READ_JOB_FAILED),
    );
  }

  /** The document as it was sent, before AWS fills in anything it refers to. */
  async getJobDocument(jobId: string): Promise<Result<string>> {
    return tryCatch(
      async () => {
        const { document } = await this.jobsClient.send(
          new GetJobDocumentCommand({ jobId, beforeSubstitution: true }),
        );

        if (!document) {
          throw AppError.internal(
            "AWS IoT GetJobDocument returned no document",
            ErrorCodes.AWS_IOT_READ_JOB_FAILED,
          );
        }

        return document;
      },
      (error) => this.mapNamedJobError(error, ErrorCodes.AWS_IOT_READ_JOB_FAILED),
    );
  }

  async listJobExecutions(jobId: string): Promise<Result<DeviceJobExecution[]>> {
    return tryCatch(
      async () => {
        const executions: DeviceJobExecution[] = [];
        let nextToken: string | undefined;

        do {
          const response = await this.jobsClient.send(
            new ListJobExecutionsForJobCommand({
              jobId,
              nextToken,
              maxResults: JOB_EXECUTIONS_PAGE_SIZE,
            }),
          );
          for (const { thingArn, jobExecutionSummary } of response.executionSummaries ?? []) {
            executions.push(this.toJobExecution({ thingArn, ...jobExecutionSummary }));
          }
          nextToken = response.nextToken;
        } while (nextToken !== undefined);

        return executions;
      },
      (error) => this.mapNamedJobError(error, ErrorCodes.AWS_IOT_READ_JOB_FAILED),
    );
  }

  async describeJobExecution(
    jobId: string,
    thingName: string,
  ): Promise<Result<DeviceJobExecutionReport>> {
    return tryCatch(
      async () => {
        const { execution } = await this.jobsClient.send(
          new DescribeJobExecutionCommand({ jobId, thingName }),
        );

        return {
          ...this.toJobExecution(execution ?? {}),
          statusDetails: execution?.statusDetails?.detailsMap ?? {},
        };
      },
      (error) => this.mapNamedJobError(error, ErrorCodes.AWS_IOT_READ_JOB_FAILED),
    );
  }

  /**
   * Cancels what is still queued. A device that already started is left to finish, and a queued one
   * can still start for a short while, because AWS cancels its execution some seconds later.
   */
  async cancelJob(jobId: string, comment: string): Promise<Result<void>> {
    return tryCatch(
      async () => {
        await this.jobsClient.send(new CancelJobCommand({ jobId, comment }));
      },
      (error) => this.mapNamedJobError(error, ErrorCodes.AWS_IOT_CANCEL_JOB_FAILED),
    );
  }

  /**
   * Fails with AWS_IOT_JOB_STATE_CONFLICT for an execution that already started, which is left to
   * finish, and for one that has ended.
   */
  async cancelJobExecution(jobId: string, thingName: string): Promise<Result<void>> {
    return tryCatch(
      async () => {
        await this.jobsClient.send(new CancelJobExecutionCommand({ jobId, thingName }));
      },
      (error) => this.mapNamedJobError(error, ErrorCodes.AWS_IOT_CANCEL_JOB_FAILED),
    );
  }

  private toJobExecution(
    execution: Pick<
      JobExecution,
      "thingArn" | "status" | "queuedAt" | "startedAt" | "lastUpdatedAt"
    >,
  ): DeviceJobExecution {
    if (!execution.thingArn || !execution.status) {
      throw AppError.internal(
        "AWS IoT returned an incomplete job execution",
        ErrorCodes.AWS_IOT_READ_JOB_FAILED,
      );
    }

    return {
      thingArn: execution.thingArn,
      status: execution.status,
      queuedAt: execution.queuedAt ?? null,
      startedAt: execution.startedAt ?? null,
      lastUpdatedAt: execution.lastUpdatedAt ?? null,
    };
  }

  // The account's MQTT broker host. ATS is the endpoint devices must use with
  // the Amazon Root CA bundle handed out alongside the certificate. The value is
  // constant per account/region and DescribeEndpoint is throttled, so a resolved
  // endpoint is cached for the process lifetime; failures are never cached.
  async describeDataEndpoint(): Promise<Result<string>> {
    if (this.cachedDataEndpoint !== null) {
      return success(this.cachedDataEndpoint);
    }

    const result = await tryCatch(
      async () => {
        const response = await this.iotClient.send(
          new DescribeEndpointCommand({ endpointType: "iot:Data-ATS" }),
        );

        if (!response.endpointAddress) {
          throw AppError.internal(
            "AWS IoT returned no endpoint address",
            ErrorCodes.AWS_IOT_DESCRIBE_ENDPOINT_FAILED,
          );
        }

        return response.endpointAddress;
      },
      (error) => this.mapError(error, ErrorCodes.AWS_IOT_DESCRIBE_ENDPOINT_FAILED),
    );

    if (result.isSuccess()) {
      this.cachedDataEndpoint = result.value;
    }

    return result;
  }

  // Bypasses the cache, so the answer reflects whether IoT answers now.
  async probeDataEndpoint(): Promise<Result<void>> {
    return tryCatch(
      async () => {
        await this.iotClient.send(new DescribeEndpointCommand({ endpointType: "iot:Data-ATS" }));
      },
      (error) => this.mapError(error, ErrorCodes.AWS_IOT_DESCRIBE_ENDPOINT_FAILED),
    );
  }

  // Live broker connectivity from the fleet index (thingConnectivity STATUS
  // indexing). Things absent from the response (not yet indexed, or the index
  // still building after first enable) are simply missing from the map.
  async searchThingsConnectivity(
    thingNames: string[],
  ): Promise<Result<Map<string, ThingConnectivity>>> {
    return tryCatch(
      async () => {
        const chunks = this.chunkThingNames(thingNames);
        let failed = false;
        const documents = (
          await Promise.all(
            chunks.map((chunk) =>
              this.searchIndexLimiter.run(async () => {
                if (failed) return [];
                const controller = new AbortController();
                const timer = setTimeout(() => controller.abort(), SEARCH_INDEX_BATCH_TIMEOUT_MS);
                try {
                  return await this.searchThingsChunk(chunk, controller.signal);
                } catch (error) {
                  failed = true;
                  if (controller.signal.aborted)
                    throw new Error("AWS IoT search index batch timed out");
                  throw error;
                } finally {
                  clearTimeout(timer);
                }
              }),
            ),
          )
        ).flat();

        const connectivity = new Map<string, ThingConnectivity>();
        for (const thing of documents) {
          if (thing.thingName) {
            connectivity.set(thing.thingName, this.toThingConnectivity(thing.thingName, thing));
          }
        }

        return connectivity;
      },
      (error) => this.mapError(error, ErrorCodes.AWS_IOT_SEARCH_INDEX_FAILED),
    );
  }

  private async searchThingsChunk(
    thingNames: string[],
    signal: AbortSignal,
  ): Promise<ThingDocument[]> {
    const queryString = thingNames.map((name) => `thingName:"${name}"`).join(" OR ");
    const things: ThingDocument[] = [];
    let nextToken: string | undefined;

    do {
      signal.throwIfAborted();
      const response = await this.iotClient.send(
        new SearchIndexCommand({ queryString, nextToken }),
        { abortSignal: signal },
      );
      signal.throwIfAborted();
      things.push(...(response.things ?? []));
      nextToken = response.nextToken;
    } while (nextToken !== undefined);

    return things;
  }

  private toThingConnectivity(thingName: string, thing: ThingDocument): ThingConnectivity {
    const timestamp = thing.connectivity?.timestamp;

    return {
      thingName,
      connected: thing.connectivity?.connected ?? false,
      lastSeenAt:
        timestamp !== undefined && timestamp > 0 ? new Date(timestamp).toISOString() : null,
    };
  }

  private chunkThingNames(thingNames: string[]): string[][] {
    const chunks: string[][] = [];
    let current: string[] = [];
    let currentLength = 0;

    for (const name of thingNames) {
      const termLength = name.length + SEARCH_INDEX_TERM_OVERHEAD;
      if (
        current.length > 0 &&
        (current.length >= SEARCH_INDEX_MAX_TERMS ||
          currentLength + termLength > SEARCH_INDEX_MAX_QUERY_CHARS)
      ) {
        chunks.push(current);
        current = [];
        currentLength = 0;
      }

      current.push(name);
      currentLength += termLength;
    }

    if (current.length > 0) {
      chunks.push(current);
    }

    return chunks;
  }

  async updateCertificateStatus(
    certificateId: string,
    status: CertificateStatus,
  ): Promise<Result<void>> {
    return tryCatch(
      async () => {
        await this.iotClient.send(
          new UpdateCertificateCommand({ certificateId, newStatus: status }),
        );
      },
      (error) => this.mapError(error, ErrorCodes.AWS_IOT_UPDATE_CERT_FAILED),
    );
  }

  // Creating a job names no existing one, so what AWS did not find is a target.
  private mapCreateJobError(error: unknown): AppError {
    if (error instanceof ResourceNotFoundException) {
      return AppError.notFound(error.message, ErrorCodes.AWS_IOT_THING_NOT_FOUND);
    }

    return this.mapJobError(error, ErrorCodes.AWS_IOT_CREATE_JOB_FAILED);
  }

  // For calls that name an existing job.
  private mapNamedJobError(error: unknown, code: ErrorCodes): AppError {
    if (error instanceof ResourceNotFoundException) {
      return AppError.notFound(error.message, ErrorCodes.AWS_IOT_JOB_NOT_FOUND);
    }

    if (error instanceof InvalidStateTransitionException) {
      return AppError.conflict(error.message, ErrorCodes.AWS_IOT_JOB_STATE_CONFLICT);
    }

    return this.mapJobError(error, code);
  }

  // Answers a caller handles rather than reports get a code of their own.
  private mapJobError(error: unknown, code: ErrorCodes): AppError {
    if (error instanceof ResourceAlreadyExistsException) {
      return AppError.conflict(error.message, ErrorCodes.AWS_IOT_JOB_ALREADY_EXISTS);
    }

    const isThrottled =
      error instanceof IoTServiceException &&
      (error.name === "ThrottlingException" || error.$metadata.httpStatusCode === 429);
    if (isThrottled) {
      return AppError.tooManyRequests(error.message, ErrorCodes.AWS_IOT_JOBS_THROTTLED);
    }

    const endpoint = this.awsConfig.iotJobsEndpoint;
    const refusedByLocalEndpoint =
      endpoint !== "" && error instanceof Error && "code" in error && error.code === "ECONNREFUSED";
    if (refusedByLocalEndpoint) {
      return AppError.internal(
        `Device jobs endpoint ${endpoint} refused the connection; is the local rig running?`,
        code,
      );
    }

    return this.mapError(error, code);
  }

  private mapError(error: unknown, code: ErrorCodes): AppError {
    if (error instanceof AppError) {
      return error;
    }

    const message = error instanceof Error ? error.message : "Unknown error";

    // AWS rejecting the request's content is the caller's error, not an
    // outage. ValidationException covers attribute payloads,
    // InvalidRequestException malformed names and other bad input.
    if (
      error instanceof Error &&
      (error.name === "ValidationException" || error.name === "InvalidRequestException")
    ) {
      return AppError.badRequest(message, code);
    }

    return AppError.internal(message, code);
  }
}
