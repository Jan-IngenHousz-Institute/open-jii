import { constants, createHash, createPublicKey, verify } from "node:crypto";
import { crc32 } from "node:zlib";

/**
 * The sector ESP-IDF's Secure Boot v2 appends to a signed application, as the Ambyte firmware at
 * commit 2f97061090 checks it (docs/signed-images.md, flash_gui/firmware_metadata.py). Only the
 * first block counts, and every integer in it is little-endian.
 */
export const SECTOR_BYTES = 4096;

const BLOCK_BYTES = 1216;
const MAGIC = 0xe7;
const VERSION_RSA = 2;
const IMAGE_DIGEST = { start: 4, end: 36 };
const MODULUS = { start: 36, end: 420 };
const EXPONENT = { start: 420, end: 424 };
/** The modulus and exponent, with the two constants the chip's RSA hardware takes. */
const KEY = { start: 36, end: 812 };
const SIGNATURE = { start: 812, end: 1196 };
const CHECKSUM_OFFSET = 1196;
const SALT_BYTES = 32;

export class SignatureSector {
  constructor(private readonly sector: Buffer) {}

  /** Whether the holder of the trusted key signed exactly these bytes. */
  isSignedBy(trustedKeyDigest: string, signed: Buffer): boolean {
    return (
      this.isBlock() &&
      this.keyDigest() === trustedKeyDigest &&
      createHash("sha256").update(signed).digest().equals(this.field(IMAGE_DIGEST)) &&
      this.verifies(signed)
    );
  }

  /** The key's SHA-256 as ESP-IDF's tools print it. */
  keyDigest(): string {
    return createHash("sha256").update(this.field(KEY)).digest("hex");
  }

  private isBlock(): boolean {
    return (
      this.sector.length >= BLOCK_BYTES &&
      this.sector[0] === MAGIC &&
      this.sector[1] === VERSION_RSA &&
      crc32(this.sector.subarray(0, CHECKSUM_OFFSET)) === this.sector.readUInt32LE(CHECKSUM_OFFSET)
    );
  }

  private verifies(signed: Buffer): boolean {
    try {
      const key = createPublicKey({
        format: "jwk",
        key: {
          kty: "RSA",
          n: this.bigEndian(MODULUS).toString("base64url"),
          e: this.bigEndian(EXPONENT).toString("base64url"),
        },
      });

      return verify(
        "sha256",
        signed,
        { key, padding: constants.RSA_PKCS1_PSS_PADDING, saltLength: SALT_BYTES },
        this.bigEndian(SIGNATURE),
      );
    } catch {
      // A block can hold numbers that make no RSA key.
      return false;
    }
  }

  private field({ start, end }: { start: number; end: number }): Buffer {
    return this.sector.subarray(start, end);
  }

  private bigEndian(field: { start: number; end: number }): Buffer {
    return Buffer.from(this.field(field)).reverse();
  }
}
