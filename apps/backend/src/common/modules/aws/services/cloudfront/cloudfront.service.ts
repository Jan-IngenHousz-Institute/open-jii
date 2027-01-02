import { CloudFrontClient, CreateInvalidationCommand } from "@aws-sdk/client-cloudfront";
import { Injectable } from "@nestjs/common";

import { ErrorCodes } from "../../../../utils/error-codes";
import { AppError, Result, tryCatch } from "../../../../utils/fp-utils";
import { AwsConfigService } from "../config/config.service";
import type { InvalidationRequest } from "./cloudfront.types";

@Injectable()
export class AwsCloudFrontService {
  private readonly cloudFrontClient: CloudFrontClient;

  constructor(private readonly awsConfig: AwsConfigService) {
    this.cloudFrontClient = new CloudFrontClient({ region: this.awsConfig.region });
  }

  /** Succeeds once CloudFront accepts the request; its copies are gone up to a minute later. */
  async invalidate({ distributionId, paths }: InvalidationRequest): Promise<Result<void>> {
    return tryCatch(
      async () => {
        await this.cloudFrontClient.send(
          new CreateInvalidationCommand({
            DistributionId: distributionId,
            InvalidationBatch: {
              // CloudFront ignores a request whose reference it has seen before.
              CallerReference: crypto.randomUUID(),
              Paths: { Quantity: paths.length, Items: paths },
            },
          }),
        );
      },
      (error) =>
        AppError.internal(
          `CloudFront invalidation failed: ${this.reasonOf(error)}`,
          ErrorCodes.AWS_CLOUDFRONT_INVALIDATE_FAILED,
        ),
    );
  }

  /** The error's message, or its code: a refused connection to localhost has only a code. */
  private reasonOf(error: unknown): string {
    if (!(error instanceof Error)) {
      return "Unknown error";
    }
    return error.message || ("code" in error ? String(error.code) : error.name);
  }
}
