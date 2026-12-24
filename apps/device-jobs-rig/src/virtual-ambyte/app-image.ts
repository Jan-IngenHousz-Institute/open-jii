import { createHash } from "node:crypto";

import { SECTOR_BYTES, SignatureSector } from "./signature-sector.ts";
import { StorageManifest } from "./storage-manifest.ts";

const MAGIC = 0xe9;
const CHIP_ESP32_S3 = 9;
const HEADER_BYTES = 24;
const SEGMENT_HEADER_BYTES = 8;
const DIGEST_BYTES = 32;
const CHECKSUM_SEED = 0xef;
/** Both headers and ESP-IDF's application descriptor, which a unit reads before the rest. */
const PREFIX_BYTES = 288;
const DESCRIPTOR = { offset: 32, magic: 0xabcd5432 };
const VERSION = { start: 48, end: 80 };
const MANIFEST = { start: 0x120, end: 0x140 };

/** An ESP32-S3 application image, as bytes a unit received. Nothing about it is trusted yet. */
export class AppImage {
  constructor(private readonly bytes: Buffer) {}

  /** The version in the application descriptor, or undefined when there is no descriptor. */
  get version(): string | undefined {
    const hasDescriptor =
      this.bytes.length >= PREFIX_BYTES &&
      this.bytes.readUInt32LE(DESCRIPTOR.offset) === DESCRIPTOR.magic;

    return hasDescriptor
      ? this.bytes.toString("latin1", VERSION.start, VERSION.end).split("\0")[0]
      : undefined;
  }

  get isForThisChip(): boolean {
    return this.bytes[0] === MAGIC && this.bytes.readUInt16LE(12) === CHIP_ESP32_S3;
  }

  get digest(): string {
    return createHash("sha256").update(this.bytes).digest("hex");
  }

  get manifest(): StorageManifest | undefined {
    return StorageManifest.decode(this.bytes.subarray(MANIFEST.start, MANIFEST.end));
  }

  /** The checksum and the digest ESP-IDF appends, which `esp_ota_end` checks on every unit. */
  get isIntact(): boolean {
    const end = this.end();
    if (end === undefined) {
      return false;
    }

    const digestAt = end - DIGEST_BYTES;
    const digest = createHash("sha256").update(this.bytes.subarray(0, digestAt)).digest();
    return (
      this.bytes[digestAt - 1] === this.checksum() &&
      digest.equals(this.bytes.subarray(digestAt, end))
    );
  }

  isSignedBy(trustedKeyDigest: string): boolean {
    const end = this.end();
    if (end === undefined) {
      return false;
    }

    const signedEnd = Math.ceil(end / SECTOR_BYTES) * SECTOR_BYTES;
    if (this.bytes.length < signedEnd + SECTOR_BYTES) {
      return false;
    }

    const sector = new SignatureSector(this.bytes.subarray(signedEnd, signedEnd + SECTOR_BYTES));
    return sector.isSignedBy(trustedKeyDigest, this.bytes.subarray(0, signedEnd));
  }

  /** Walks the segments to the checksum that ends a 16-byte row, then the appended digest. */
  private end(): number | undefined {
    const segments = this.segments();
    if (segments === undefined) {
      return undefined;
    }

    const last = segments.at(-1)?.end ?? HEADER_BYTES;
    const end = Math.floor(last / 16 + 1) * 16 + DIGEST_BYTES;
    return end <= this.bytes.length ? end : undefined;
  }

  private segments(): { start: number; end: number }[] | undefined {
    const isImage = this.bytes.length > HEADER_BYTES && this.bytes[0] === MAGIC;
    if (!isImage) {
      return undefined;
    }

    const segments: { start: number; end: number }[] = [];
    let offset = HEADER_BYTES;

    for (let segment = 0; segment < this.bytes.readUInt8(1); segment++) {
      const start = offset + SEGMENT_HEADER_BYTES;
      if (start > this.bytes.length) {
        return undefined;
      }

      offset = start + this.bytes.readUInt32LE(offset + 4);
      segments.push({ start, end: offset });
    }

    return offset <= this.bytes.length ? segments : undefined;
  }

  private checksum(): number {
    let checksum = CHECKSUM_SEED;
    for (const { start, end } of this.segments() ?? []) {
      for (const byte of this.bytes.subarray(start, end)) {
        checksum ^= byte;
      }
    }
    return checksum;
  }
}
