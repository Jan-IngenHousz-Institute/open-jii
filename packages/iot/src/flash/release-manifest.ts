/**
 * The file list a firmware release ships with. An Ambit release carries `manifest.json` with
 * offsets and SHA-256 hashes; an Ambyte release zip carries ESP-IDF's `flasher_args.json`.
 */

export interface ReleaseFile {
  /** The asset name, or the path inside a release zip. */
  path: string;
  offset: number;
  sha256?: string;
}

/** Values esptool-js accepts; `keep` leaves the image header as built. */
export interface ReleaseFlashSettings {
  flashMode: "keep" | "qio" | "qout" | "dio" | "dout";
  flashFreq: "keep" | "80m" | "40m" | "26m" | "20m";
  flashSize: "keep";
}

const KEEP: ReleaseFlashSettings = { flashMode: "keep", flashFreq: "keep", flashSize: "keep" };
const FLASH_MODES = ["keep", "qio", "qout", "dio", "dout"] as const;
const FLASH_FREQS = ["keep", "80m", "40m", "26m", "20m"] as const;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const parseOffset = (value: unknown): number | undefined =>
  typeof value === "string" && /^0x[0-9a-f]+$/i.test(value) ? Number.parseInt(value, 16) : undefined;

const isFlashMode = (value: unknown): value is ReleaseFlashSettings["flashMode"] =>
  typeof value === "string" && (FLASH_MODES as readonly string[]).includes(value);

const isFlashFreq = (value: unknown): value is ReleaseFlashSettings["flashFreq"] =>
  typeof value === "string" && (FLASH_FREQS as readonly string[]).includes(value);

export class ReleaseManifestError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ReleaseManifestError";
  }
}

export class ReleaseManifest {
  private constructor(
    readonly files: readonly ReleaseFile[],
    readonly settings: ReleaseFlashSettings,
  ) {}

  /** `manifest.json` of an Ambit release: `flash` lists file, offset, size and sha256. */
  static fromAmbit(json: unknown): ReleaseManifest {
    if (!isRecord(json) || !Array.isArray(json.flash)) {
      throw new ReleaseManifestError("manifest.json has no flash list");
    }

    const files = json.flash.map((entry: unknown) => {
      const offset = isRecord(entry) ? parseOffset(entry.offset) : undefined;
      if (!isRecord(entry) || typeof entry.file !== "string" || offset === undefined) {
        throw new ReleaseManifestError("manifest.json has a flash entry without a file or offset");
      }

      return {
        path: entry.file,
        offset,
        sha256: typeof entry.sha256 === "string" ? entry.sha256 : undefined,
      };
    });

    return new ReleaseManifest(files, KEEP);
  }

  /** ESP-IDF's `flasher_args.json`: `flash_files` maps offsets to paths inside the zip. */
  static fromAmbyte(json: unknown): ReleaseManifest {
    if (!isRecord(json) || !isRecord(json.flash_files)) {
      throw new ReleaseManifestError("flasher_args.json has no flash_files");
    }

    const files = Object.entries(json.flash_files).map(([key, path]) => {
      const offset = parseOffset(key);
      if (offset === undefined || typeof path !== "string") {
        throw new ReleaseManifestError(`flasher_args.json has an unreadable entry at ${key}`);
      }

      return { path, offset };
    });

    const settings = isRecord(json.flash_settings) ? json.flash_settings : {};
    const flashMode = isFlashMode(settings.flash_mode) ? settings.flash_mode : "keep";
    const flashFreq = isFlashFreq(settings.flash_freq) ? settings.flash_freq : "keep";

    return new ReleaseManifest(
      files.sort((a, b) => a.offset - b.offset),
      { flashMode, flashFreq, flashSize: "keep" },
    );
  }
}
