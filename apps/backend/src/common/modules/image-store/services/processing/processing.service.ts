import { Injectable, Logger } from "@nestjs/common";
import sharp from "sharp";
import type { SharpOptions } from "sharp";

import {
  UPLOADED_IMAGE_MAX_BYTES,
  UPLOADED_IMAGE_MAX_SIDE,
  UPLOADED_IMAGE_TYPES,
} from "@repo/api/shared/uploaded-image";
import type { UploadedImageType } from "@repo/api/shared/uploaded-image";

import { AsyncQueue } from "../../../../utils/async-queue";
import { ErrorCodes } from "../../../../utils/error-codes";
import { AppError, failure, success } from "../../../../utils/fp-utils";
import type { Result } from "../../../../utils/fp-utils";
import { IMAGE_KINDS } from "../../image-kinds";
import type { ImageKind } from "../../image-kinds";

const SIGNATURES: Record<UploadedImageType, (bytes: Buffer) => boolean> = {
  "image/jpeg": (bytes) => bytes.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff])),
  "image/png": (bytes) => bytes.subarray(0, 8).equals(Buffer.from("\x89PNG\r\n\x1a\n", "latin1")),
  "image/webp": (bytes) =>
    bytes.toString("latin1", 0, 4) === "RIFF" && bytes.toString("latin1", 8, 12) === "WEBP",
};

// Decode time grows with the number of scans, and a file of 200 KB can hold thousands. Ordinary
// encoders write about a dozen.
const MAX_JPEG_SCANS = 100;
const JPEG_SCAN_MARKER = Buffer.from([0xff, 0xda]);

// By default the library also refuses an image that decodes in full with a warning. This still
// refuses one that is cut short.
const READ_OPTIONS: SharpOptions = { failOn: "error" };

// Each waiting image holds its whole upload in memory.
const MAX_WAITING_IMAGES = 10;

@Injectable()
export class ImageProcessingService {
  private readonly logger = new Logger(ImageProcessingService.name);
  // An image the checks accept can take a few hundred megabytes to decode.
  private readonly oneAtATime = new AsyncQueue(1);

  /** Checks an uploaded file and re-encodes it to its kind's square, with no metadata. */
  async process(kind: ImageKind, bytes: Uint8Array): Promise<Result<Buffer>> {
    if (bytes.byteLength > UPLOADED_IMAGE_MAX_BYTES) {
      return failure(
        AppError.badRequest(
          `The image is over ${UPLOADED_IMAGE_MAX_BYTES} bytes`,
          ErrorCodes.IMAGE_TOO_LARGE,
        ),
      );
    }

    const input = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    // The library reads more formats than the store accepts, so it only sees these three.
    const type = UPLOADED_IMAGE_TYPES.find((candidate) => SIGNATURES[candidate](input));
    if (type === undefined || (type === "image/jpeg" && this.hasTooManyScans(input))) {
      return failure(this.notSupported());
    }

    const waiting = this.oneAtATime.getStatus().queueLength;
    if (waiting >= MAX_WAITING_IMAGES) {
      this.logger.warn({
        msg: "An uploaded image was turned away because too many are waiting",
        errorCode: ErrorCodes.IMAGE_STORE_BUSY,
        operation: "processImage",
        waiting,
      });
      return failure(
        AppError.unavailable("Too many images are waiting", ErrorCodes.IMAGE_STORE_BUSY),
      );
    }

    return new Promise((resolve, reject) => {
      this.oneAtATime.add(() => this.reencode(kind, input).then(resolve, reject));
    });
  }

  private countScanMarkers(bytes: Buffer): number {
    let count = 0;
    let at = bytes.indexOf(JPEG_SCAN_MARKER);
    while (at !== -1 && count <= MAX_JPEG_SCANS) {
      count++;
      at = bytes.indexOf(JPEG_SCAN_MARKER, at + JPEG_SCAN_MARKER.length);
    }
    return count;
  }

  /**
   * Skips each segment by its length, because metadata can hold the bytes of a scan marker. Where
   * the structure breaks, every such pair in the rest counts, so that a crafted file cannot hide
   * scans.
   */
  private hasTooManyScans(jpeg: Buffer): boolean {
    const isRestart = (code: number) => code >= 0xd0 && code <= 0xd7;
    let scans = 0;
    let at = 2;

    while (scans <= MAX_JPEG_SCANS) {
      // A marker may be padded with any number of FF bytes.
      while (jpeg[at] === 0xff && jpeg[at + 1] === 0xff) {
        at++;
      }
      const code = jpeg[at] === 0xff ? jpeg[at + 1] : 0;
      if (code === 0xd9) {
        return false;
      }

      const length = at + 4 <= jpeg.length ? jpeg.readUInt16BE(at + 2) : 0;
      const end = at + 2 + length;
      const hasLength = code >= 0xc0 && code !== 0xd8 && !isRestart(code);
      if (!hasLength || length < 2 || end > jpeg.length) {
        return scans + this.countScanMarkers(jpeg.subarray(at)) > MAX_JPEG_SCANS;
      }

      at = end;
      if (code === 0xda) {
        scans++;
        // Padding is passed one byte at a time, so the marker behind it is still seen.
        while (
          at < jpeg.length &&
          (jpeg[at] !== 0xff ||
            jpeg[at + 1] === 0 ||
            jpeg[at + 1] === 0xff ||
            isRestart(jpeg[at + 1]))
        ) {
          at++;
        }
      }
    }
    return true;
  }

  private async reencode(kind: ImageKind, input: Buffer): Promise<Result<Buffer>> {
    try {
      // metadata() decodes no pixels, so the library's own limit is lifted for it alone: an image
      // over that limit is then refused for its size, by the check below.
      const { width, height } = await sharp(input, {
        ...READ_OPTIONS,
        limitInputPixels: false,
      }).metadata();
      if (width > UPLOADED_IMAGE_MAX_SIDE || height > UPLOADED_IMAGE_MAX_SIDE) {
        return failure(
          AppError.badRequest(
            `The image is over ${UPLOADED_IMAGE_MAX_SIDE} pixels on a side`,
            ErrorCodes.IMAGE_DIMENSIONS_TOO_LARGE,
          ),
        );
      }

      // Reads every pixel. The crop below stops at its last row, so alone it accepts a tall
      // image whose end is missing.
      await sharp(input, READ_OPTIONS).stats();

      const { side, format } = IMAGE_KINDS[kind];
      // Metadata, colour profile included, is dropped unless a keep or with method asks for it.
      const output = await sharp(input, READ_OPTIONS)
        .autoOrient()
        .resize({ width: side, height: side, fit: "cover", position: "centre" })
        .toFormat(format)
        .toBuffer();
      return success(output);
    } catch (error) {
      this.logger.warn({
        msg: "An uploaded image did not decode",
        errorCode: ErrorCodes.IMAGE_NOT_SUPPORTED,
        operation: "processImage",
        error: error instanceof Error ? error.message : "Unknown error",
      });
      return failure(this.notSupported());
    }
  }

  private notSupported(): AppError {
    return AppError.badRequest(
      "The file is not a JPEG, PNG or WebP image",
      ErrorCodes.IMAGE_NOT_SUPPORTED,
    );
  }
}
