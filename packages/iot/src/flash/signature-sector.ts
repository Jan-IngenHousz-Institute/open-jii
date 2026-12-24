/**
 * The sector ESP-IDF's Secure Boot v2 appends to a signed application: one RSA-3072 signature
 * block over everything before the sector, then erased bytes. Every integer in it is
 * little-endian, and WebCrypto takes big-endian ones.
 */
import { crc32Bytes } from "../utils/crc32/crc32.ts";

export const SIGNATURE_SECTOR_BYTES = 4096;

const BLOCK_BYTES = 1216;
/** Magic byte, block version for RSA, two reserved bytes. */
const HEADER = [0xe7, 0x02, 0x00, 0x00];
const IMAGE_DIGEST = { start: 4, end: 36 };
const MODULUS = { start: 36, end: 420 };
const EXPONENT = { start: 420, end: 424 };
/** The modulus and exponent, with the two constants the chip's RSA hardware takes. */
const KEY = { start: 36, end: 812 };
const SIGNATURE = { start: 812, end: 1196 };
const CHECKSUM_OFFSET = 1196;
const PSS_SALT_BYTES = 32;

type Bytes = Uint8Array<ArrayBuffer>;

const isAll = (bytes: Uint8Array, value: number) => bytes.every((byte) => byte === value);

const hex = (bytes: Uint8Array) =>
  Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");

/** A JSON Web Key's integer: big-endian, no leading zero byte, base64url. */
function jwkInteger(littleEndian: Uint8Array): string {
  const bigEndian = Array.from(littleEndian).reverse();
  const start = bigEndian.findIndex((byte) => byte !== 0);
  const text = String.fromCharCode(...bigEndian.slice(Math.max(start, 0)));

  return btoa(text).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export class SignatureSector {
  private constructor(private readonly block: Bytes) {}

  /** An unsigned image can still be padded over the sector its signature would take. */
  static isErased(sector: Bytes): boolean {
    return isAll(sector, 0xff);
  }

  /**
   * The sector's one signature block, or undefined when its header, checksum or padding is not
   * what a signer writes. Bytes after the block are signed by nobody, so they have to be erased.
   */
  static read(sector: Bytes): SignatureSector | undefined {
    if (sector.length !== SIGNATURE_SECTOR_BYTES) {
      return undefined;
    }

    const block = sector.subarray(0, BLOCK_BYTES);
    const view = new DataView(block.buffer, block.byteOffset, block.byteLength);

    const hasHeader = HEADER.every((byte, index) => block[index] === byte);
    const hasChecksum =
      crc32Bytes(block.subarray(0, CHECKSUM_OFFSET)) === view.getUint32(CHECKSUM_OFFSET, true);
    const isPadded =
      isAll(block.subarray(CHECKSUM_OFFSET + 4), 0x00) && isAll(sector.subarray(BLOCK_BYTES), 0xff);

    return hasHeader && hasChecksum && isPadded ? new SignatureSector(block) : undefined;
  }

  /** Whether the block was made for these bytes. */
  async names(signed: Bytes): Promise<boolean> {
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", signed));
    return hex(digest) === hex(this.field(IMAGE_DIGEST));
  }

  /** Whether the block's own key signed these bytes. Whose key that is, `keyDigest` says. */
  async verifies(signed: Bytes): Promise<boolean> {
    const algorithm = { name: "RSA-PSS", hash: "SHA-256" };
    const jwk = {
      kty: "RSA",
      n: jwkInteger(this.field(MODULUS)),
      e: jwkInteger(this.field(EXPONENT)),
    };
    const signature = Uint8Array.from(this.field(SIGNATURE)).reverse();

    try {
      const key = await crypto.subtle.importKey("jwk", jwk, algorithm, false, ["verify"]);
      return await crypto.subtle.verify(
        { name: "RSA-PSS", saltLength: PSS_SALT_BYTES },
        key,
        signature,
        signed,
      );
    } catch {
      // A block can hold numbers that make no RSA key.
      return false;
    }
  }

  /** The key's SHA-256 as ESP-IDF's tools print it, lower-case hex. */
  async keyDigest(): Promise<string> {
    return hex(new Uint8Array(await crypto.subtle.digest("SHA-256", this.field(KEY))));
  }

  private field({ start, end }: { start: number; end: number }): Bytes {
    return this.block.subarray(start, end);
  }
}
