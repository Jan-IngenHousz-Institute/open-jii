/**
 * Copied from the Ambyte firmware at commit 2f97061090 (v2.25.1):
 *   components/ota_policy/ota_manifest.c   the 32 bytes and the order of the refusals
 */
export type StorageRefusal =
  | "running_manifest_invalid"
  | "candidate_manifest_invalid"
  | "present_versions_invalid"
  | "candidate_cannot_read_present"
  | "fallback_cannot_read_written"
  | "qualified_fallback_mismatch";

const MANIFEST_BYTES = 32;
const MAGIC = "AMBYTEM1";
const SCHEMA = 1;
const TARGET_ESP32_S3 = 9;
const MAX_FORMAT = 31;

/** Which storage formats an image reads and writes, and which one its fallback writes. */
export class StorageManifest {
  /** What every signed release carries so far. */
  static readonly FIRST = new StorageManifest(0b10, 1, 1);

  constructor(
    /** Bit n is set when the image reads format n. */
    readonly readable: number,
    readonly written: number,
    readonly fallback: number,
  ) {}

  /** Undefined when the bytes are not a manifest this firmware accepts. */
  static decode(bytes: Buffer): StorageManifest | undefined {
    const isManifest =
      bytes.length === MANIFEST_BYTES &&
      bytes.toString("latin1", 0, 8) === MAGIC &&
      bytes.readUInt16LE(8) === SCHEMA &&
      bytes.readUInt16LE(10) === MANIFEST_BYTES &&
      bytes.readUInt16LE(12) === TARGET_ESP32_S3 &&
      bytes.readUInt16LE(14) === 0 &&
      bytes.readUInt32LE(28) === 0;
    if (!isManifest) {
      return undefined;
    }

    const manifest = new StorageManifest(
      bytes.readUInt32LE(16),
      bytes.readUInt32LE(20),
      bytes.readUInt32LE(24),
    );
    return manifest.isValid ? manifest : undefined;
  }

  get isValid(): boolean {
    const isFormat = (format: number) => format >= 1 && format <= MAX_FORMAT;

    return (
      isFormat(this.written) &&
      isFormat(this.fallback) &&
      !this.reads(0) &&
      this.reads(this.written)
    );
  }

  /** Why a unit running this image refuses the candidate, given the formats its card holds. */
  refusalOf(
    candidate: StorageManifest | undefined,
    present = (1 << this.written) >>> 0,
  ): StorageRefusal | undefined {
    if (!this.isValid) {
      return "running_manifest_invalid";
    }
    if (!candidate?.isValid) {
      return "candidate_manifest_invalid";
    }
    if (present === 0 || (present & 1) === 1) {
      return "present_versions_invalid";
    }

    const needed = (present | (1 << this.written)) >>> 0;
    if ((candidate.readable & needed) >>> 0 !== needed) {
      return "candidate_cannot_read_present";
    }
    if (!this.reads(candidate.written)) {
      return "fallback_cannot_read_written";
    }
    return candidate.fallback === this.written ? undefined : "qualified_fallback_mismatch";
  }

  private reads(format: number): boolean {
    return ((this.readable >>> format) & 1) === 1;
  }
}
