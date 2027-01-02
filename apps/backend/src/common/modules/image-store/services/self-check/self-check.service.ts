import { HttpService } from "@nestjs/axios";
import { Injectable, Logger } from "@nestjs/common";
import type { OnApplicationBootstrap } from "@nestjs/common";
import { randomBytes } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import sharp from "sharp";

import { ErrorCodes } from "../../../../utils/error-codes";
import { AwsAdapter } from "../../../aws/aws.adapter";
import { ImageStoreAdapter } from "../../image-store.adapter";

interface TestOwner {
  kind: "avatar";
  ownerId: string;
}

/**
 * Where it is switched on, proves once per start that an image can be stored, loaded from its
 * public address and deleted, and that an owner's folder can be cleared. It logs each step, and a
 * failure is only logged.
 */
@Injectable()
export class ImageStoreSelfCheckService implements OnApplicationBootstrap {
  private readonly logger = new Logger(ImageStoreSelfCheckService.name);
  /** Fields so a spec can shorten them without fake timers. */
  pollEveryMs = 5_000;
  giveUpAfterMs = 3 * 60_000;
  requestTimeoutMs = 10_000;

  constructor(
    private readonly awsAdapter: AwsAdapter,
    private readonly imageStore: ImageStoreAdapter,
    private readonly httpService: HttpService,
  ) {}

  /** Not awaited: a slow or broken store must not hold up the start. */
  onApplicationBootstrap(): void {
    const { selfCheckEnabled, bucketName } = this.awsAdapter.getImagesConfig();
    if (selfCheckEnabled && bucketName !== "") {
      void this.run();
    }
  }

  async run(): Promise<void> {
    // An owner per run, so that two backends starting together do not delete each other's image.
    const owner: TestOwner = {
      kind: "avatar",
      ownerId: `self-check-${randomBytes(4).toString("hex")}`,
    };
    let key = "";
    let url = "";
    const steps: [name: string, perform: () => Promise<void>][] = [
      [
        "store",
        async () => {
          key = await this.storeTestImage(owner, "white");
          url = this.addressOf(key);
        },
      ],
      ["load", () => this.expectImage(url)],
      ["delete", () => this.deleteTestImage(owner, key)],
      ["gone", () => this.waitUntilGone(url)],
      [
        "sweep",
        async () => {
          url = this.addressOf(await this.storeTestImage(owner, "black"));
          await this.sweep(owner, url);
        },
      ],
    ];

    for (const [step, perform] of steps) {
      try {
        await perform();
      } catch (error) {
        const failure = { errorCode: ErrorCodes.IMAGE_STORE_SELF_CHECK_FAILED, step, url };
        this.logger.error({
          msg: "Image store self-check step failed",
          operation: "selfCheck",
          ...failure,
          error: this.reasonOf(error),
        });
        if (step === "load") {
          await this.cleanUp(owner, key, url);
        }
        this.logger.error({
          msg: `Image store self-check failed at step "${step}"`,
          operation: "selfCheck",
          ...failure,
        });
        return;
      }
      this.logger.log({
        msg: "Image store self-check step passed",
        operation: "selfCheck",
        step,
        url,
      });
    }

    this.logger.log({
      msg: "Image store self-check passed",
      operation: "selfCheck",
      status: "success",
    });
  }

  private async storeTestImage(owner: TestOwner, background: string): Promise<string> {
    const bytes = await sharp({ create: { width: 64, height: 64, channels: 3, background } })
      .png()
      .toBuffer();

    const stored = await this.imageStore.store({ ...owner, bytes });
    if (stored.isFailure()) {
      throw stored.error;
    }
    return stored.value.key;
  }

  private addressOf(key: string): string {
    const url = this.imageStore.urlOf(key);
    if (url === null) {
      throw new Error("The image store is not configured");
    }
    return url;
  }

  private async expectImage(url: string): Promise<void> {
    const { status, contentType } = await this.request(url);
    if (status !== 200 || contentType !== "image/webp") {
      throw new Error(`Expected 200 with image/webp, got ${status} with ${contentType}`);
    }
  }

  private async deleteTestImage(owner: TestOwner, key: string): Promise<void> {
    const removed = await this.imageStore.delete({ ...owner, key });
    if (removed.isFailure()) {
      throw removed.error;
    }
    if (!removed.value.deleted) {
      throw new Error("The store did not recognise the key it had just answered");
    }
  }

  /** An image left by a failure here is removed by the bucket's own rule after a day. */
  private async sweep(owner: TestOwner, url: string): Promise<void> {
    const removed = await this.imageStore.deleteAll(owner);
    if (removed.isFailure()) {
      throw removed.error;
    }
    if (removed.value.deleted === 0) {
      throw new Error("The store found nothing to delete in a folder that holds an image");
    }
    await this.waitUntilGone(url);
  }

  /** Without this, a broken address would leave one more image in the store at every start. */
  private async cleanUp(owner: TestOwner, key: string, url: string): Promise<void> {
    try {
      await this.deleteTestImage(owner, key);
      this.logger.log({
        msg: "Image store self-check test image cleaned up",
        operation: "selfCheck",
        url,
      });
    } catch (error) {
      this.logger.warn({
        msg: "Image store self-check test image could not be cleaned up",
        operation: "selfCheck",
        errorCode: ErrorCodes.IMAGE_STORE_SELF_CHECK_FAILED,
        url,
        error: this.reasonOf(error),
      });
    }
  }

  /** Only a 403 or 404 says the image is gone. Any other answer, or none, is asked again. */
  private async waitUntilGone(url: string): Promise<void> {
    const giveUpAt = Date.now() + this.giveUpAfterMs;

    for (;;) {
      let lastAnswer: string;
      try {
        const { status } = await this.request(url);
        if (status === 403 || status === 404) {
          return;
        }
        lastAnswer = `it still answers ${status}`;
      } catch (error) {
        lastAnswer = `the last request got no answer: ${this.reasonOf(error)}`;
      }

      if (Date.now() + this.pollEveryMs > giveUpAt) {
        throw new Error(`Not gone after ${this.giveUpAfterMs} ms: ${lastAnswer}`);
      }
      await delay(this.pollEveryMs, undefined, { ref: false });
    }
  }

  private async request(url: string): Promise<{ status: number; contentType: string }> {
    const response = await this.httpService.axiosRef.get<ArrayBuffer>(url, {
      responseType: "arraybuffer",
      timeout: this.requestTimeoutMs,
      validateStatus: () => true,
    });
    return { status: response.status, contentType: String(response.headers["content-type"]) };
  }

  /** The error's message, or its code: a refused connection to localhost has only a code. */
  private reasonOf(error: unknown): string {
    if (!(error instanceof Error)) {
      return "Unknown error";
    }
    return error.message || ("code" in error ? String(error.code) : error.name);
  }
}
