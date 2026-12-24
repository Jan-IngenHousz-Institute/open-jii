/**
 * Small Ambyte application images for tests, laid out as ESP-IDF builds them and signed with a
 * key pair made on the spot, so no test needs the published image or its key.
 */
import type { AmbyteStorage } from "../../driver/ambyte/interface.ts";
import { crc32Bytes } from "../../utils/crc32/crc32.ts";

type Bytes = Uint8Array<ArrayBuffer>;

export interface AppImageFacts {
  version: string;
  chipId?: number;
  /** Null leaves the storage manifest out. */
  storage?: AmbyteStorage | null;
}

const SECTOR_BYTES = 4096;
const SEGMENT_BYTES = 1024;
const ESP32_S3 = 9;

async function sha256(data: Bytes): Promise<Bytes> {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", data));
}

const hex = (bytes: Uint8Array) =>
  Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");

function bigEndianOf(base64url = ""): Uint8Array {
  const base64 = base64url.replace(/-/g, "+").replace(/_/g, "/");
  return Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
}

/** One segment opening with the application descriptor and the storage manifest, unsigned. */
export async function buildAppImage({
  version,
  chipId = ESP32_S3,
  storage = { readable: [1], written: 1, fallback: 1 },
}: AppImageFacts): Promise<Bytes> {
  const segmentEnd = 24 + 8 + SEGMENT_BYTES;
  const hashedEnd = Math.floor(segmentEnd / 16 + 1) * 16;
  const image = new Uint8Array(hashedEnd + 32);
  const view = new DataView(image.buffer);
  const encoder = new TextEncoder();

  image[0] = 0xe9;
  image[1] = 1;
  image[23] = 1;
  view.setUint16(12, chipId, true);
  view.setUint32(28, SEGMENT_BYTES, true);

  view.setUint32(32, 0xabcd5432, true);
  image.set(encoder.encode(version), 48);

  if (storage !== null) {
    image.set(encoder.encode("AMBYTEM1"), 0x120);
    view.setUint16(0x128, 1, true);
    view.setUint16(0x12a, 32, true);
    view.setUint16(0x12c, chipId, true);
    view.setUint32(
      0x130,
      storage.readable.reduce((bits, format) => bits | (1 << format), 0),
      true,
    );
    view.setUint32(0x134, storage.written, true);
    view.setUint32(0x138, storage.fallback, true);
  }

  image[hashedEnd - 1] = image.subarray(32, segmentEnd).reduce((sum, byte) => sum ^ byte, 0xef);
  image.set(await sha256(image.subarray(0, hashedEnd)), hashedEnd);

  return image;
}

/** A release key of the test's own. */
export class AppImageSigner {
  private constructor(
    private readonly keys: CryptoKeyPair,
    private readonly key: Bytes,
    /** What a check that trusts this signer is given. */
    readonly keyDigest: string,
  ) {}

  static async create(): Promise<AppImageSigner> {
    const algorithm = {
      name: "RSA-PSS",
      hash: "SHA-256",
      modulusLength: 3072,
      publicExponent: new Uint8Array([1, 0, 1]),
    };
    const keys = await crypto.subtle.generateKey(algorithm, true, ["sign", "verify"]);
    const { n, e } = await crypto.subtle.exportKey("jwk", keys.publicKey);

    // The two constants for the chip's RSA hardware stay zero: only the chip computes with them.
    const key = new Uint8Array(776);
    key.set(bigEndianOf(n).reverse(), 0);
    key.set(bigEndianOf(e).reverse(), 384);

    return new AppImageSigner(keys, key, hex(await sha256(key)));
  }

  /** The image padded to a sector, with the signature sector after it. */
  async sign(image: Bytes): Promise<Bytes> {
    const signedEnd = Math.ceil(image.length / SECTOR_BYTES) * SECTOR_BYTES;
    const release = new Uint8Array(signedEnd + SECTOR_BYTES).fill(0xff);
    release.set(image);

    const signed = release.slice(0, signedEnd);
    const signature = await crypto.subtle.sign(
      { name: "RSA-PSS", saltLength: 32 },
      this.keys.privateKey,
      signed,
    );

    const block = new Uint8Array(1216);
    block.set([0xe7, 0x02]);
    block.set(await sha256(signed), 4);
    block.set(this.key, 36);
    block.set(new Uint8Array(signature).reverse(), 812);
    release.set(AppImageSigner.withChecksum(block), signedEnd);

    return release;
  }

  /** The block with its own checksum, for a test that changed a byte the checksum covers. */
  static withChecksum(block: Bytes): Bytes {
    const summed = block.slice();
    new DataView(summed.buffer).setUint32(1196, crc32Bytes(block.subarray(0, 1196)), true);
    return summed;
  }
}
