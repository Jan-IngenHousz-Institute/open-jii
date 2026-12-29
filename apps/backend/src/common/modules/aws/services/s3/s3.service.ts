import {
  DeleteObjectCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  NoSuchKey,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { Injectable } from "@nestjs/common";

import { ErrorCodes } from "../../../../utils/error-codes";
import { AppError, Result, tryCatch } from "../../../../utils/fp-utils";
import { AwsConfigService } from "../config/config.service";
import type { IotUploadUrl, PutImageRequest, SignedDownloadUrl } from "./s3.types";

const PRESIGNED_URL_EXPIRY_SECONDS = 900; // 15 minutes

// Long enough for a download manager to start every part of a large export in turn.
const EXPORT_DOWNLOAD_EXPIRY_SECONDS = 3600;

// The most keys S3 takes in one DeleteObjects request.
const DELETE_BATCH_SIZE = 1000;

@Injectable()
export class AwsS3Service {
  private readonly s3Client: S3Client;
  private localImagesClient: S3Client | undefined;

  constructor(private readonly awsConfig: AwsConfigService) {
    this.s3Client = new S3Client({ region: this.awsConfig.region });
  }

  // Separated from the callers so tests can spy on this method (ESM exports are not configurable).
  protected createSignedUrl(
    command: PutObjectCommand | GetObjectCommand,
    expiresIn = PRESIGNED_URL_EXPIRY_SECONDS,
  ): Promise<string> {
    return getSignedUrl(this.s3Client, command, { expiresIn });
  }

  /** A signed URL stops working when the credentials that signed it expire, whatever it says. */
  protected async signingCredentialsExpiry(): Promise<Date | undefined> {
    const credentials = await this.s3Client.config.credentials();
    return credentials.expiration;
  }

  async getIotUploadUrl(experimentId: string): Promise<Result<IotUploadUrl>> {
    return tryCatch(
      async () => {
        const key = `large-iot/${experimentId}/${crypto.randomUUID()}.json`;
        const command = new PutObjectCommand({
          Bucket: this.awsConfig.s3Config.largeIotBucketName,
          Key: key,
          ContentType: "application/json",
        });

        const uploadUrl = await this.createSignedUrl(command);

        return {
          uploadUrl,
          key,
          expiresAt: new Date(Date.now() + PRESIGNED_URL_EXPIRY_SECONDS * 1000),
        };
      },
      (error) => this.toAppError(error, ErrorCodes.AWS_S3_PRESIGN_FAILED),
    );
  }

  /** A link that downloads one export file straight from the bucket under `fileName`. */
  async getExportDownloadUrl(key: string, fileName: string): Promise<Result<SignedDownloadUrl>> {
    return tryCatch(
      async () => {
        const command = new GetObjectCommand({
          Bucket: this.awsConfig.s3Config.dataExportsBucketName,
          Key: key,
          ResponseContentDisposition: `attachment; filename="${fileName}"`,
        });

        const url = await this.createSignedUrl(command, EXPORT_DOWNLOAD_EXPIRY_SECONDS);
        const signedExpiry = Date.now() + EXPORT_DOWNLOAD_EXPIRY_SECONDS * 1000;
        const credentialsExpiry = (await this.signingCredentialsExpiry())?.getTime() ?? Infinity;

        return { url, expiresAt: new Date(Math.min(signedExpiry, credentialsExpiry)) };
      },
      (error) => this.toAppError(error, ErrorCodes.AWS_S3_PRESIGN_FAILED),
    );
  }

  /** The text of a small object in the export bucket, or null when it does not exist. */
  async readExportObject(key: string): Promise<Result<string | null>> {
    return tryCatch(
      async () => {
        try {
          const response = await this.s3Client.send(
            new GetObjectCommand({
              Bucket: this.awsConfig.s3Config.dataExportsBucketName,
              Key: key,
            }),
          );

          return (await response.Body?.transformToString("utf-8")) ?? null;
        } catch (error) {
          if (error instanceof NoSuchKey) {
            return null;
          }
          throw error;
        }
      },
      (error) => this.toAppError(error, ErrorCodes.AWS_S3_READ_FAILED),
    );
  }

  async putImage(request: PutImageRequest): Promise<Result<void>> {
    return tryCatch(
      async () => {
        await this.imagesClient().send(
          new PutObjectCommand({
            Bucket: this.awsConfig.imagesConfig.bucketName,
            Key: request.key,
            Body: request.body,
            ContentType: request.contentType,
            CacheControl: request.cacheControl,
          }),
        );
      },
      (error) => this.toImageError(error, "write", ErrorCodes.AWS_S3_WRITE_FAILED),
    );
  }

  /** Succeeds for an object that is already gone, as S3 does. */
  async deleteImage(key: string): Promise<Result<void>> {
    return tryCatch(
      async () => {
        await this.imagesClient().send(
          new DeleteObjectCommand({ Bucket: this.awsConfig.imagesConfig.bucketName, Key: key }),
        );
      },
      (error) => this.toImageError(error, "delete", ErrorCodes.AWS_S3_DELETE_FAILED),
    );
  }

  async listImages(prefix: string): Promise<Result<string[]>> {
    return tryCatch(
      async () => {
        const keys: string[] = [];
        let continuationToken: string | undefined;

        do {
          const response = await this.imagesClient().send(
            new ListObjectsV2Command({
              Bucket: this.awsConfig.imagesConfig.bucketName,
              Prefix: prefix,
              ContinuationToken: continuationToken,
            }),
          );
          keys.push(...(response.Contents ?? []).flatMap(({ Key }) => Key ?? []));
          continuationToken = response.NextContinuationToken;
        } while (continuationToken !== undefined);

        return keys;
      },
      (error) => this.toImageError(error, "list", ErrorCodes.AWS_S3_LIST_FAILED),
    );
  }

  /** A failure can leave some of the images deleted. */
  async deleteImages(keys: string[]): Promise<Result<void>> {
    return tryCatch(
      async () => {
        for (let start = 0; start < keys.length; start += DELETE_BATCH_SIZE) {
          const batch = keys.slice(start, start + DELETE_BATCH_SIZE);
          const { Errors: refused = [] } = await this.imagesClient().send(
            new DeleteObjectsCommand({
              Bucket: this.awsConfig.imagesConfig.bucketName,
              Delete: { Objects: batch.map((key) => ({ Key: key })), Quiet: true },
            }),
          );
          // S3 answers 200 even when it refuses some of the keys.
          if (refused.length > 0) {
            throw new Error(`${refused.length} of ${batch.length} refused, ${refused[0].Code}`);
          }
        }
      },
      (error) => this.toImageError(error, "delete", ErrorCodes.AWS_S3_DELETE_FAILED),
    );
  }

  /** A local stand-in gets placeholder credentials: a real access key must never reach it. */
  private imagesClient(): S3Client {
    const { endpoint } = this.awsConfig.imagesConfig;
    if (!endpoint) {
      return this.s3Client;
    }

    this.localImagesClient ??= new S3Client({
      region: this.awsConfig.region,
      endpoint,
      forcePathStyle: true,
      maxAttempts: 1,
      credentials: { accessKeyId: "local", secretAccessKey: "local" },
    });
    return this.localImagesClient;
  }

  private toImageError(
    error: unknown,
    action: "write" | "delete" | "list",
    code: ErrorCodes,
  ): AppError {
    return AppError.internal(`Image ${action} failed: ${this.reasonOf(error)}`, code);
  }

  /** The error's message, or its code: a refused connection to localhost has only a code. */
  private reasonOf(error: unknown): string {
    if (!(error instanceof Error)) {
      return "Unknown error";
    }
    return error.message || ("code" in error ? String(error.code) : error.name);
  }

  private toAppError(error: unknown, code: ErrorCodes): AppError {
    if (error instanceof AppError) {
      return error;
    }
    const errorMessage = error instanceof Error ? error.message : "Unknown error";
    return AppError.internal(errorMessage, code);
  }
}
