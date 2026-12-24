import { isSameFirmwareVersion } from "@/util/firmware-family";
import type { BenchFlashFamily } from "@/util/firmware-family";

import type { FlashWritten } from "@repo/api/domains/iot/device-action/iot-device-action.schema";
import type { ReasonCode } from "@repo/api/shared/errors";
import type { AmbyteImageRefusal, AmbyteStorage, FlashImage } from "@repo/iot";
import {
  AMBYTE_RELEASE_KEY_DIGESTS,
  AmbyteAppImage,
  AmbyteImageRefusedError,
  FLASH_FAMILY_SPECS,
  FlashPlan,
  FlashRefusedError,
} from "@repo/iot";

import type { BenchFlashFailure } from "./bench-flash";
import { FlashStopped } from "./flash-stopped";
import type { UnitStorage } from "./web-serial-access";

/** A release's images; an image without a SHA-256 is one the release publishes no digest for. */
export interface BenchFlashManifest {
  version: string;
  files: readonly { file: string; offset: number; sha256?: string }[];
}

export interface BenchFlashRelease {
  tag: string;
  manifest: BenchFlashManifest;
  download(file: string): Promise<Uint8Array<ArrayBuffer>>;
}

export type ReleaseCheck =
  | { outcome: "passed"; release: CheckedRelease }
  | { outcome: "refused"; failure: BenchFlashFailure };

const IMAGE_REFUSALS = {
  damaged: "RELEASE_IMAGE_DAMAGED",
  unsigned: "RELEASE_NOT_SIGNED",
  "bad-signature": "RELEASE_SIGNATURE_INVALID",
  "untrusted-key": "RELEASE_SIGNED_BY_OTHER_KEY",
} as const satisfies Record<AmbyteImageRefusal, ReasonCode>;

interface DownloadedImage extends FlashImage {
  data: Uint8Array<ArrayBuffer>;
}

const isAmbyteApp = (image: FlashImage) =>
  FLASH_FAMILY_SPECS.ambyte.regions.some(
    (region) => region.name === "app" && region.offset === image.offset,
  );

const hex = (bytes: ArrayBuffer) =>
  Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("");

/**
 * A release's images, downloaded and found fit for one unit. A session writes no other release,
 * and `check` alone makes one, so no way to a flash passes it by. It needs no port, so it runs
 * before credentials are issued for the unit.
 */
export class CheckedRelease {
  private constructor(
    private readonly family: BenchFlashFamily,
    private readonly images: readonly FlashImage[],
    readonly tag: string,
    readonly version: string,
    /** The release's storage was compared with nothing, so only an empty unit may take it. */
    readonly isForBlankUnit: boolean,
  ) {}

  /**
   * `unfinished` is the release whose write onto the unit failed part way. It was found fit for
   * this unit before that write began, so it may go on again while the unit cannot answer.
   */
  static async check(
    family: BenchFlashFamily,
    release: BenchFlashRelease,
    unit: UnitStorage,
    unfinished: FlashWritten | null,
  ): Promise<ReleaseCheck> {
    const { version } = release.manifest;
    // What the unit declares now outranks what an earlier write was checked against.
    const isWrittenAgain = unit.kind !== "declared" && unfinished?.tag === release.tag;

    try {
      const images = await CheckedRelease.download(release);
      const isForBlankUnit = family === "ambyte" && unit.kind === "blank" && !isWrittenAgain;
      const checked = new CheckedRelease(family, images, release.tag, version, isForBlankUnit);
      checked.checkLayout();

      if (family === "ambyte") {
        const app = await CheckedRelease.verifiedApp(version, images);
        const storage = CheckedRelease.declaredStorage(version, app);
        if (!isWrittenAgain) {
          CheckedRelease.checkStorage(version, app, storage, unit, unfinished);
        }
      }

      return { outcome: "passed", release: checked };
    } catch (error) {
      if (error instanceof FlashStopped) {
        return { outcome: "refused", failure: error.failure };
      }
      throw error;
    }
  }

  /** The release's images, with any written for this unit alone in the same session. */
  planWith(perUnit: readonly FlashImage[]): FlashPlan {
    return FlashPlan.for(this.family, [...this.images, ...perUnit]);
  }

  private checkLayout(): void {
    try {
      this.planWith([]);
    } catch (error) {
      if (error instanceof FlashRefusedError) {
        throw new FlashStopped({ step: "download", code: "RELEASE_LAYOUT_REFUSED", values: {} });
      }
      throw error;
    }
  }

  private static async download(release: BenchFlashRelease): Promise<DownloadedImage[]> {
    const images: DownloadedImage[] = [];

    for (const entry of release.manifest.files) {
      const data = await release.download(entry.file).catch(() => {
        throw new FlashStopped({
          step: "download",
          code: "RELEASE_DOWNLOAD_FAILED",
          values: { file: entry.file },
        });
      });

      const isDigestWrong =
        entry.sha256 !== undefined &&
        hex(await crypto.subtle.digest("SHA-256", data)) !== entry.sha256;
      if (isDigestWrong) {
        throw new FlashStopped({
          step: "download",
          code: "IMAGE_DIGEST_MISMATCH",
          values: { file: entry.file },
        });
      }

      images.push({ name: entry.file, offset: entry.offset, data });
    }

    return images;
  }

  /** The application image, signed by a trusted key and naming the release's own version. */
  private static async verifiedApp(
    version: string,
    images: readonly DownloadedImage[],
  ): Promise<AmbyteAppImage> {
    const image = images.find(isAmbyteApp);
    if (image === undefined) {
      throw new FlashStopped({ step: "download", code: "RELEASE_LAYOUT_REFUSED", values: {} });
    }

    const app = await AmbyteAppImage.verify(image.data, AMBYTE_RELEASE_KEY_DIGESTS).catch(
      (error: unknown) => {
        throw error instanceof AmbyteImageRefusedError
          ? new FlashStopped({
              step: "check_release",
              code: IMAGE_REFUSALS[error.reason],
              values: { version },
            })
          : error;
      },
    );

    const { chip } = FLASH_FAMILY_SPECS.ambyte;
    if (app.chip !== chip) {
      throw new FlashStopped({
        step: "check_release",
        code: "RELEASE_CHIP_MISMATCH",
        values: { version, expected: chip, reported: app.chip },
      });
    }

    if (!isSameFirmwareVersion(app.version, version)) {
      throw new FlashStopped({
        step: "check_release",
        code: "RELEASE_VERSION_MISMATCH",
        values: { version, reported: app.version },
      });
    }

    return app;
  }

  private static declaredStorage(version: string, app: AmbyteAppImage): AmbyteStorage {
    if (app.storage === null) {
      throw new FlashStopped({
        step: "check_storage",
        code: "RELEASE_STORAGE_UNDECLARED",
        values: { version },
      });
    }

    return app.storage;
  }

  private static checkStorage(
    version: string,
    app: AmbyteAppImage,
    storage: AmbyteStorage,
    unit: UnitStorage,
    unfinished: FlashWritten | null,
  ): void {
    if (unit.kind === "unknown") {
      throw new FlashStopped(
        unfinished === null
          ? { step: "check_storage", code: "UNIT_STORAGE_UNKNOWN", values: { version } }
          : {
              step: "check_storage",
              code: "UNIT_WRITE_UNFINISHED",
              values: { version, unfinished: unfinished.tag },
            },
      );
    }

    const losesMeasurements = unit.kind === "declared" && !app.keepsStorageOf(unit.formats);
    if (losesMeasurements) {
      throw new FlashStopped({
        step: "check_storage",
        code: "RELEASE_STORAGE_MISMATCH",
        values: {
          version,
          releaseFormat: storage.written,
          releaseFallback: storage.fallback,
          unitFormat: AmbyteAppImage.heldBy(unit.formats).written,
        },
      });
    }
  }
}
