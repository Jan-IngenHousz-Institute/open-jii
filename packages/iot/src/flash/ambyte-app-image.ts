import type { AmbyteStorage } from "../driver/ambyte/interface.ts";
import { FLASH_FAMILY_SPECS } from "./flash-families.ts";
import type { FlashChip } from "./flash-families.ts";
import { SIGNATURE_SECTOR_BYTES, SignatureSector } from "./signature-sector.ts";

/**
 * The keys whose Ambyte releases are flashed, each the SHA-256 of the key as a signature block
 * holds it. A new release key joins here through review, before its first release.
 */
export const AMBYTE_RELEASE_KEY_DIGESTS: readonly string[] = [
  "224fa9409f97a2116f637cf4d07f6c734ec3e2c9a442ecac581be92d8108530f",
];

export type AmbyteImageRefusal =
  /** The image does not hold together, or is not the one its signature was made for. */
  | "damaged"
  | "unsigned"
  | "bad-signature"
  /** Signed, by a key nobody reviewed. */
  | "untrusted-key"
  | "wrong-chip"
  | "no-storage-manifest";

export class AmbyteImageRefusedError extends Error {
  constructor(
    readonly reason: AmbyteImageRefusal,
    /** The chip the image is built for, when that is the reason. */
    readonly chip?: string,
  ) {
    super(`The Ambyte application image is refused: ${reason}`);
    this.name = "AmbyteImageRefusedError";
  }
}

type Bytes = Uint8Array<ArrayBuffer>;

const IMAGE_MAGIC = 0xe9;
const IMAGE_HEADER_BYTES = 24;
const SEGMENT_HEADER_BYTES = 8;
const SHA256_BYTES = 32;
const CHIP_ID_OFFSET = 12;
const HASH_APPENDED_OFFSET = 23;

/** ESP-IDF's application descriptor opens the first segment, right after both headers. */
const DESCRIPTOR = { offset: 32, magic: 0xabcd5432 };
const VERSION = { start: 48, end: 80 };

const CHIPS = new Map<number, FlashChip>([
  [5, "ESP32-C3"],
  [9, "ESP32-S3"],
]);

/** The firmware's own block after the descriptor; its signature covers it. */
const STORAGE_MANIFEST = { start: 0x120, end: 0x140 };
const STORAGE_MAGIC = "AMBYTEM1";
const STORAGE_SCHEMA = 1;
const STORAGE_TARGET = 9;
const MAX_STORAGE_FORMAT = 31;

/** The one format every unit held before firmware declared any. */
const FIRST_STORAGE: AmbyteStorage = { readable: [1], written: 1, fallback: 1 };

const viewOf = (bytes: Bytes) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

/**
 * An Ambyte release's application image. An instance exists only once its signature sector was
 * verified against a trusted key, and its facts are read after that.
 */
export class AmbyteAppImage {
  private constructor(
    readonly version: string,
    readonly storage: AmbyteStorage,
  ) {}

  static async verify(
    data: Bytes,
    trustedKeyDigests: readonly string[] = AMBYTE_RELEASE_KEY_DIGESTS,
  ): Promise<AmbyteAppImage> {
    const signedEnd = AmbyteAppImage.signedEnd(data);
    const signed = data.subarray(0, signedEnd);
    const appended = data.subarray(signedEnd);
    if (SignatureSector.isErased(appended)) {
      throw new AmbyteImageRefusedError("unsigned");
    }

    const sector = SignatureSector.read(appended);
    if (sector === undefined) {
      throw new AmbyteImageRefusedError("bad-signature");
    }
    if (!(await sector.names(signed))) {
      throw new AmbyteImageRefusedError("damaged");
    }
    if (!(await sector.verifies(signed))) {
      throw new AmbyteImageRefusedError("bad-signature");
    }
    if (!trustedKeyDigests.includes(await sector.keyDigest())) {
      throw new AmbyteImageRefusedError("untrusted-key");
    }

    const chip = AmbyteAppImage.chipOf(signed);
    if (chip !== FLASH_FAMILY_SPECS.ambyte.chip) {
      throw new AmbyteImageRefusedError("wrong-chip", chip);
    }

    return new AmbyteAppImage(AmbyteAppImage.versionOf(signed), AmbyteAppImage.storageOf(signed));
  }

  /**
   * Whether a unit's stored measurements stay readable under this image and under the firmware it
   * can fall back to. `running` is what the unit declares; one that declares nothing holds the
   * first format. Two images on that format are all that is known to be safe over a cable, since
   * a unit does not say which other formats its storage already holds.
   */
  keepsStorageOf(running: AmbyteStorage | null): boolean {
    const held = running ?? FIRST_STORAGE;
    const isFirstFormat =
      held.written === FIRST_STORAGE.written && this.storage.written === FIRST_STORAGE.written;

    return (
      isFirstFormat &&
      this.storage.readable.includes(held.written) &&
      held.readable.includes(this.storage.written) &&
      this.storage.fallback === held.written
    );
  }

  /** Where the signature sector starts: the image's own end, rounded up to a sector. */
  private static signedEnd(data: Bytes): number {
    const imageEnd = AmbyteAppImage.imageEnd(data);
    const signedEnd = Math.ceil(imageEnd / SIGNATURE_SECTOR_BYTES) * SIGNATURE_SECTOR_BYTES;

    if (data.length === imageEnd || data.length === signedEnd) {
      throw new AmbyteImageRefusedError("unsigned");
    }
    if (data.length !== signedEnd + SIGNATURE_SECTOR_BYTES) {
      throw new AmbyteImageRefusedError("damaged");
    }

    return signedEnd;
  }

  /** Walks the segments to the checksum byte that ends a 16-byte row, then the appended SHA-256. */
  private static imageEnd(data: Bytes): number {
    const view = viewOf(data);
    const isImage =
      data.length > IMAGE_HEADER_BYTES &&
      data[0] === IMAGE_MAGIC &&
      data[HASH_APPENDED_OFFSET] === 1;
    if (!isImage) {
      throw new AmbyteImageRefusedError("damaged");
    }

    let offset = IMAGE_HEADER_BYTES;
    for (let segment = 0; segment < view.getUint8(1); segment++) {
      if (offset + SEGMENT_HEADER_BYTES > data.length) {
        throw new AmbyteImageRefusedError("damaged");
      }
      offset += SEGMENT_HEADER_BYTES + view.getUint32(offset + 4, true);
    }

    const end = Math.floor(offset / 16 + 1) * 16 + SHA256_BYTES;
    if (end > data.length) {
      throw new AmbyteImageRefusedError("damaged");
    }
    return end;
  }

  /** `chip 6` for one no family here uses. */
  private static chipOf(signed: Bytes): string {
    const chipId = viewOf(signed).getUint16(CHIP_ID_OFFSET, true);
    return CHIPS.get(chipId) ?? `chip ${chipId}`;
  }

  private static versionOf(signed: Bytes): string {
    if (viewOf(signed).getUint32(DESCRIPTOR.offset, true) !== DESCRIPTOR.magic) {
      throw new AmbyteImageRefusedError("damaged");
    }

    const text = new TextDecoder().decode(signed.subarray(VERSION.start, VERSION.end));
    return text.split("\0")[0] ?? "";
  }

  /**
   * Magic, schema, length, target chip, a reserved half word, then the readable formats as a bit
   * set, the written format, the format the fallback writes, and reserved flags.
   */
  private static storageOf(signed: Bytes): AmbyteStorage {
    const block = signed.subarray(STORAGE_MANIFEST.start, STORAGE_MANIFEST.end);
    const view = viewOf(block);

    const isManifest =
      new TextDecoder().decode(block.subarray(0, 8)) === STORAGE_MAGIC &&
      view.getUint16(8, true) === STORAGE_SCHEMA &&
      view.getUint16(10, true) === block.length &&
      view.getUint16(12, true) === STORAGE_TARGET &&
      view.getUint16(14, true) === 0 &&
      view.getUint32(28, true) === 0;
    if (!isManifest) {
      throw new AmbyteImageRefusedError("no-storage-manifest");
    }

    const bits = view.getUint32(16, true);
    const readable = Array.from({ length: MAX_STORAGE_FORMAT + 1 }, (_, format) => format).filter(
      (format) => ((bits >>> format) & 1) === 1,
    );
    const written = view.getUint32(20, true);
    const fallback = view.getUint32(24, true);

    const isFallbackFormat = fallback >= 1 && fallback <= MAX_STORAGE_FORMAT;
    if (readable.includes(0) || !readable.includes(written) || !isFallbackFormat) {
      throw new AmbyteImageRefusedError("no-storage-manifest");
    }
    return { readable, written, fallback };
  }
}
