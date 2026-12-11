import {
  IoTClient,
  CreateThingCommand,
  DeleteThingCommand,
  DescribeThingCommand,
  AddThingToThingGroupCommand,
  CreateKeysAndCertificateCommand,
  AttachThingPrincipalCommand,
  DetachThingPrincipalCommand,
  AttachPolicyCommand,
  UpdateCertificateCommand,
  DescribeEndpointCommand,
  ListThingPrincipalsCommand,
  SearchIndexCommand,
} from "@aws-sdk/client-iot";
import type { ThingDocument } from "@aws-sdk/client-iot";
import { Injectable } from "@nestjs/common";

import { ErrorCodes } from "../../../../utils/error-codes";
import { AppError, Result, success, tryCatch } from "../../../../utils/fp-utils";
import { AwsConfigService } from "../config/config.service";
import { ConcurrencyLimiter } from "./concurrency-limiter";
import type {
  CreateThingInput,
  CreatedThing,
  DescribedThing,
  CertificateResult,
  CertificateStatus,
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

@Injectable()
export class AwsIotService {
  private readonly iotClient: IoTClient;
  private readonly searchIndexLimiter = new ConcurrencyLimiter(SEARCH_INDEX_MAX_CONCURRENCY);
  private cachedDataEndpoint: string | null = null;

  constructor(private readonly awsConfig: AwsConfigService) {
    this.iotClient = new IoTClient({
      region: this.awsConfig.region,
      maxAttempts: 1,
      requestHandler: {
        connectionTimeout: 3_000,
        requestTimeout: 8_000,
        throwOnRequestTimeout: true,
      },
    });
  }

  async createThing(
    input: CreateThingInput,
    beforeGrouping?: () => Promise<void>,
  ): Promise<Result<CreatedThing>> {
    return tryCatch(
      async () => {
        const response = await this.iotClient.send(
          new CreateThingCommand({
            thingName: input.thingName,
            thingTypeName: this.awsConfig.deviceThingTypeName,
            attributePayload: { attributes: input.attributes },
          }),
          { abortSignal: AbortSignal.timeout(10_000) },
        );

        if (!response.thingName || !response.thingArn) {
          throw AppError.internal(
            "AWS IoT CreateThing returned an incomplete response",
            ErrorCodes.AWS_IOT_CREATE_THING_FAILED,
          );
        }

        await beforeGrouping?.();
        await this.iotClient.send(
          new AddThingToThingGroupCommand({
            thingName: response.thingName,
            thingGroupName: this.awsConfig.deviceThingGroupName,
          }),
          { abortSignal: AbortSignal.timeout(10_000) },
        );

        return { thingName: response.thingName, thingArn: response.thingArn };
      },
      (error) =>
        error instanceof Error && error.name === "ResourceAlreadyExistsException"
          ? AppError.conflict(
              "An AWS Thing with this name already exists",
              ErrorCodes.AWS_IOT_THING_ALREADY_EXISTS,
            )
          : this.mapError(error, ErrorCodes.AWS_IOT_CREATE_THING_FAILED),
    );
  }

  async describeThing(thingName: string): Promise<Result<DescribedThing | null>> {
    const result = await tryCatch(
      async () => {
        const { thingArn, attributes, version } = await this.iotClient.send(
          new DescribeThingCommand({ thingName }),
          { abortSignal: AbortSignal.timeout(10_000) },
        );
        if (!thingArn || version === undefined) {
          throw AppError.internal("AWS IoT DescribeThing returned an incomplete response");
        }
        return { thingArn, attributes: attributes ?? {}, version };
      },
      (error) => this.mapError(error, ErrorCodes.AWS_IOT_DESCRIBE_THING_FAILED),
    );
    return result.isFailure() && result.error.statusCode === 404 ? success(null) : result;
  }

  async deleteThing(thingName: string, expectedVersion?: number): Promise<Result<void>> {
    return tryCatch(
      async () => {
        await this.iotClient.send(new DeleteThingCommand({ thingName, expectedVersion }), {
          abortSignal: AbortSignal.timeout(10_000),
        });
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
        await this.iotClient.send(new AttachThingPrincipalCommand({ thingName, principal }), {
          abortSignal: AbortSignal.timeout(10_000),
        });
      },
      (error) => this.mapError(error, ErrorCodes.AWS_IOT_ATTACH_PRINCIPAL_FAILED),
    );
  }

  async detachThingPrincipal(thingName: string, principal: string): Promise<Result<void>> {
    return tryCatch(
      async () => {
        await this.iotClient.send(new DetachThingPrincipalCommand({ thingName, principal }), {
          abortSignal: AbortSignal.timeout(10_000),
        });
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
            { abortSignal: AbortSignal.timeout(10_000) },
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
          { abortSignal: AbortSignal.timeout(10_000) },
        );
      },
      (error) => this.mapError(error, ErrorCodes.AWS_IOT_UPDATE_CERT_FAILED),
    );
  }

  private mapError(error: unknown, code: ErrorCodes): AppError {
    if (error instanceof AppError) {
      return error;
    }

    const message = error instanceof Error ? error.message : "Unknown error";

    if (
      error instanceof Error &&
      error.name === "ResourceNotFoundException" &&
      (code === ErrorCodes.AWS_IOT_LIST_PRINCIPALS_FAILED ||
        code === ErrorCodes.AWS_IOT_DELETE_THING_FAILED ||
        code === ErrorCodes.AWS_IOT_DESCRIBE_THING_FAILED ||
        code === ErrorCodes.AWS_IOT_UPDATE_CERT_FAILED ||
        code === ErrorCodes.AWS_IOT_ATTACH_PRINCIPAL_FAILED)
    ) {
      return AppError.notFound(message, code);
    }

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
