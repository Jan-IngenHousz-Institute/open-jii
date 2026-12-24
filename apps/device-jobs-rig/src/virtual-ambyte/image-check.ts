/**
 * Copied from the Ambyte firmware at commit 2f97061090 (v2.25.1):
 *   components/ota_update/ota_update.c    the checks in ota_do_update, in this order
 *   components/ota_policy/ota_policy.c    ota_image_admit, from the first signed release on
 * The details are the firmware's own words, and a unit reports them as its reason.
 */
import type { AppImage } from "./app-image.ts";
import { isSameVersion } from "./job-decision.ts";
import type { InstallOrder } from "./job-decision.ts";
import type { StorageManifest } from "./storage-manifest.ts";

/** tools/keys/release_firmware.keyid */
export const PRODUCTION_KEY_DIGEST =
  "224fa9409f97a2116f637cf4d07f6c734ec3e2c9a442ecac581be92d8108530f";

/** tools/keys/first_signed_release.version */
const FIRST_SIGNED_RELEASE = { major: 2, minor: 12 };

const NOT_AN_IMAGE =
  "not_an_image: URL served non-firmware (HTML?) \u2014 use a release-asset .bin";

export interface RunningImage {
  readonly version: string;
  readonly manifest: StorageManifest;
}

/** What the running image checks in a downloaded one before it changes the boot slot. */
export class ImageCheck {
  constructor(
    private readonly running: RunningImage,
    private readonly trustedKeyDigest: string,
  ) {}

  /** The reason a unit reports for not installing the image, or undefined when it installs it. */
  refusalOf(image: AppImage, order: InstallOrder): string | undefined {
    const version = image.version;

    if (version === undefined) {
      return "ESP_FAIL";
    }
    if (!isSameVersion(version, order.version)) {
      return `image is ${version}, job expects ${order.version.slice(0, 32)}`;
    }
    if (!image.isForThisChip) {
      return NOT_AN_IMAGE;
    }
    if (image.digest !== order.sha256.toLowerCase()) {
      return "sha256 mismatch: downloaded image is not the released one";
    }
    if (ImageCheck.checksSignaturesOn(this.running.version)) {
      return this.admissionRefusalOf(image);
    }
    return image.isIntact ? undefined : NOT_AN_IMAGE;
  }

  /** A unit on an unsigned release takes any image whose digest and version are right. */
  static checksSignaturesOn(runningVersion: string): boolean {
    const [major = 0, minor = 0] = runningVersion.replace(/^[vV]/, "").split(".").map(Number);

    return (
      major > FIRST_SIGNED_RELEASE.major ||
      (major === FIRST_SIGNED_RELEASE.major && minor >= FIRST_SIGNED_RELEASE.minor)
    );
  }

  private admissionRefusalOf(image: AppImage): string | undefined {
    if (!image.isIntact || !image.isSignedBy(this.trustedKeyDigest)) {
      return "signature_invalid";
    }
    return this.running.manifest.refusalOf(image.manifest);
  }
}
