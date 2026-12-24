/**
 * The `manifest.json` a MiniPAR or an Ambit release ships beside its images: the version the build
 * reports, and each image's asset name, offset and SHA-256.
 */

export interface FlashManifestFile {
  /** The release asset's name. */
  file: string;
  offset: number;
  /** Lower-case hex. */
  sha256: string;
}

export class FlashManifestError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FlashManifestError";
  }
}

export const FLASH_MANIFEST_ASSET = "manifest.json";

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const OFFSET = /^0x[0-9a-f]+$/i;
const SHA256 = /^[0-9a-f]{64}$/i;

export class FlashManifest {
  private constructor(
    readonly version: string,
    readonly files: readonly FlashManifestFile[],
  ) {}

  static parse(json: unknown): FlashManifest {
    if (!isRecord(json) || typeof json.version !== "string" || json.version.trim() === "") {
      throw new FlashManifestError("manifest.json names no version");
    }
    if (!Array.isArray(json.flash) || json.flash.length === 0) {
      throw new FlashManifestError("manifest.json has no flash list");
    }

    const files = json.flash.map((entry: unknown) => FlashManifest.file(entry));

    return new FlashManifest(json.version.trim(), files);
  }

  fileAt(offset: number): FlashManifestFile | undefined {
    return this.files.find((file) => file.offset === offset);
  }

  private static file(entry: unknown): FlashManifestFile {
    const { file, offset, sha256 } = isRecord(entry) ? entry : {};

    if (
      typeof file !== "string" ||
      typeof offset !== "string" ||
      !OFFSET.test(offset) ||
      typeof sha256 !== "string" ||
      !SHA256.test(sha256)
    ) {
      throw new FlashManifestError(
        "manifest.json has a flash entry without a file, offset or SHA-256",
      );
    }

    return { file, offset: Number.parseInt(offset, 16), sha256: sha256.toLowerCase() };
  }
}
