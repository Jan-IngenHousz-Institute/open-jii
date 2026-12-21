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
  ResourceAlreadyExistsException,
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
    this.iotClient = new IoTClient({ region: this.awsConfig.region });
  }

  // A thing that already exists under the name is returned and put in the group again, so a
  // caller that failed after creating it can call this once more.
  async createThing(input: CreateThingInput): Promise<Result<CreatedThing>> {
    return tryCatch(
      async () => {
        const thing = await this.createOrDescribeThing(input);

        await this.iotClient.send(
          new AddThingToThingGroupCommand({
            thingName: thing.thingName,
            thingGroupName: this.awsConfig.deviceThingGroupName,
          }),
        );

        return thing;
      },
      (error) => this.mapError(error, ErrorCodes.AWS_IOT_CREATE_THING_FAILED),
    );
  }

  // CreateThing succeeds again for the same type and attributes and refuses different ones,
  // so a thing whose attributes changed since is read instead.
  private async createOrDescribeThing(input: CreateThingInput): Promise<CreatedThing> {
    try {
      const response = await this.iotClient.send(
        new CreateThingCommand({
          thingName: input.thingName,
          thingTypeName: this.awsConfig.deviceThingTypeName,
          attributePayload: { attributes: input.attributes },
        }),
      );

      return this.createdThing(response.thingName, response.thingArn, "CreateThing", true);
    } catch (error) {
      if (!(error instanceof ResourceAlreadyExistsException)) {
        throw error;
      }

      const existing = await this.iotClient.send(
        new DescribeThingCommand({ thingName: input.thingName }),
      );
      return this.createdThing(existing.thingName, existing.thingArn, "DescribeThing", false);
    }
  }

  private createdThing(
    thingName: string | undefined,
    thingArn: string | undefined,
    command: string,
    created: boolean,
  ): CreatedThing {
    if (!thingName || !thingArn) {
      throw AppError.internal(
        `AWS IoT ${command} returned an incomplete response`,
        ErrorCodes.AWS_IOT_CREATE_THING_FAILED,
      );
    }

    return { thingName, thingArn, created };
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
