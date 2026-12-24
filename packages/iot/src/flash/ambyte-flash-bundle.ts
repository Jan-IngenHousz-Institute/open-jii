/**
 * The flash bundle an Ambyte release ships as `ambyte-iot-v<version>.zip`: the build's own
 * `flasher_args.json` and the images it lists. The bundle carries no settings image, since a
 * public asset holds no unit's credentials, and no per-image digest.
 */

export interface AmbyteBundleFile {
  /** The image's path inside the bundle. */
  file: string;
  offset: number;
}

export class AmbyteFlashBundleError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AmbyteFlashBundleError";
  }
}

export const AMBYTE_FLASHER_ARGS = "flasher_args.json";

const BUNDLE_ASSET = /^ambyte-iot-v.+\.zip$/;
const OFFSET = /^0x[0-9a-f]+$/i;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export class AmbyteFlashBundle {
  private constructor(
    readonly version: string,
    readonly files: readonly AmbyteBundleFile[],
  ) {}

  /** Whether a release asset is a firmware bundle; the repository also publishes schedules. */
  static isBundleAsset(name: string): boolean {
    return BUNDLE_ASSET.test(name);
  }

  /** `version` is the release's, since `flasher_args.json` names none. */
  static parse(json: unknown, version: string): AmbyteFlashBundle {
    const flashFiles = isRecord(json) ? json.flash_files : undefined;
    if (!isRecord(flashFiles) || Object.keys(flashFiles).length === 0) {
      throw new AmbyteFlashBundleError(`${AMBYTE_FLASHER_ARGS} has no flash_files`);
    }

    const files = Object.entries(flashFiles).map(([offset, file]) =>
      AmbyteFlashBundle.file(offset, file),
    );

    return new AmbyteFlashBundle(version, files);
  }

  private static file(offset: string, file: unknown): AmbyteBundleFile {
    if (!OFFSET.test(offset) || typeof file !== "string" || file === "") {
      throw new AmbyteFlashBundleError(
        `${AMBYTE_FLASHER_ARGS} has a flash_files entry without an offset or a file`,
      );
    }

    return { file, offset: Number.parseInt(offset, 16) };
  }
}
