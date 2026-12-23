import { Injectable } from "@nestjs/common";
import { createHash } from "node:crypto";

import { ErrorCodes } from "../../utils/error-codes";
import { AppError, failure, success } from "../../utils/fp-utils";
import type { Result } from "../../utils/fp-utils";
import { AwsAdapter } from "../aws/aws.adapter";
import { IMAGE_KINDS } from "./image-kinds";
import type { ImageKind } from "./image-kinds";
import type {
  DeleteAllImagesRequest,
  DeleteImageRequest,
  StoreImageRequest,
} from "./image-store.types";
import { ImageProcessingService } from "./services/processing/processing.service";

// Browsers keep an image five minutes. The CDN keeps none today; s-maxage caps its copy at a day
// if it is ever allowed one.
const CACHE_CONTROL = "public, max-age=300, s-maxage=86400";

const OWNER_ID = /^[A-Za-z0-9_-]+$/;
const CONTENT_HASH = /^[0-9a-f]{64}$/;

@Injectable()
export class ImageStoreAdapter {
  constructor(
    private readonly awsAdapter: AwsAdapter,
    private readonly processingService: ImageProcessingService,
  ) {}

  /** The same image gets the same address again: do not delete the old one when they are equal. */
  async store({ kind, ownerId, bytes }: StoreImageRequest): Promise<Result<{ url: string }>> {
    const refusal = this.refusalFor(ownerId);
    if (refusal) {
      return failure(refusal);
    }

    const processed = await this.processingService.process(kind, bytes);
    if (processed.isFailure()) {
      return processed;
    }

    const { format } = IMAGE_KINDS[kind];
    const hash = createHash("sha256").update(processed.value).digest("hex");
    const key = `${this.ownerFolder(kind, ownerId)}${hash}.${format}`;
    const written = await this.awsAdapter.putImage({
      key,
      body: processed.value,
      contentType: `image/${format}`,
      cacheControl: CACHE_CONTROL,
    });
    if (written.isFailure()) {
      return written;
    }

    return success({ url: `${this.awsAdapter.getImagesConfig().baseUrl}/${key}` });
  }

  /**
   * Deletes only an address this store made for this owner; any other is left alone and answered
   * with `deleted: false`. Safe to repeat after a failure.
   */
  async delete({ kind, ownerId, url }: DeleteImageRequest): Promise<Result<{ deleted: boolean }>> {
    const refusal = this.refusalFor(ownerId);
    if (refusal) {
      return failure(refusal);
    }

    const key = this.ownKeyOf(url, kind, ownerId);
    if (key === null) {
      return success({ deleted: false });
    }

    const removed = await this.awsAdapter.deleteImage(key);
    if (removed.isFailure()) {
      return removed;
    }

    const invalidated = await this.dropCdnCopies(`/${key}`);
    if (invalidated.isFailure()) {
      return invalidated;
    }

    return success({ deleted: true });
  }

  /** Deletes every image of this kind the owner has. Safe to repeat after any failure. */
  async deleteAll({ kind, ownerId }: DeleteAllImagesRequest): Promise<Result<{ deleted: number }>> {
    const refusal = this.refusalFor(ownerId);
    if (refusal) {
      return failure(refusal);
    }

    const folder = this.ownerFolder(kind, ownerId);
    const listed = await this.awsAdapter.listImages(folder);
    if (listed.isFailure()) {
      return listed;
    }

    const removed = await this.awsAdapter.deleteImages(listed.value);
    if (removed.isFailure()) {
      return removed;
    }

    // Also for an empty folder: an earlier call may have failed after it deleted the files.
    const invalidated = await this.dropCdnCopies(`/${folder}*`);
    if (invalidated.isFailure()) {
      return invalidated;
    }

    return success({ deleted: listed.value.length });
  }

  private async dropCdnCopies(path: string): Promise<Result<void>> {
    const { cloudfrontDistributionId } = this.awsAdapter.getImagesConfig();
    if (cloudfrontDistributionId === "") {
      return success(undefined);
    }
    return this.awsAdapter.invalidateDistribution({
      distributionId: cloudfrontDistributionId,
      paths: [path],
    });
  }

  private refusalFor(ownerId: string): AppError | null {
    if (this.awsAdapter.getImagesConfig().bucketName === "") {
      return AppError.unavailable(
        "The image store is not configured",
        ErrorCodes.IMAGE_STORE_NOT_CONFIGURED,
      );
    }
    // Ids come from our own tables, so another shape is a bug in the caller, not bad input.
    if (!OWNER_ID.test(ownerId)) {
      return AppError.internal("The image owner id is not a plain id");
    }
    return null;
  }

  private ownerFolder(kind: ImageKind, ownerId: string): string {
    return `${IMAGE_KINDS[kind].folder}/${ownerId}/`;
  }

  private ownKeyOf(url: string, kind: ImageKind, ownerId: string): string | null {
    const folder = this.ownerFolder(kind, ownerId);
    const prefix = `${this.awsAdapter.getImagesConfig().baseUrl}/${folder}`;
    const extension = `.${IMAGE_KINDS[kind].format}`;
    if (!url.startsWith(prefix) || !url.endsWith(extension)) {
      return null;
    }

    const hash = url.slice(prefix.length, -extension.length);
    return CONTENT_HASH.test(hash) ? `${folder}${hash}${extension}` : null;
  }
}
