import { constants, createHash, generateKeyPairSync, sign } from "node:crypto";
import { crc32 } from "node:zlib";

const SECTOR_BYTES = 4096;
const BLOCK_BYTES = 1216;
const KEY_BITS = 3072;
const NUMBER_BYTES = 384;

const littleEndian = (value: bigint, bytes: number) =>
  Buffer.from(value.toString(16).padStart(bytes * 2, "0"), "hex").reverse();

/** The inverse of an odd number modulo 2^32, by Newton's iteration. */
const inverseModWord = (value: bigint) => {
  let inverse = 1n;
  for (let round = 0; round < 6; round++) {
    inverse = BigInt.asUintN(32, inverse * (2n - value * inverse));
  }
  return inverse;
};

/** Signs images the way ESP-IDF's Secure Boot v2 tools do, with a key that lives in the test. */
export class ImageSigner {
  private readonly keys = generateKeyPairSync("rsa", { modulusLength: KEY_BITS });

  /** Modulus, exponent, R squared and m-prime, as a signature block holds them. */
  private readonly keyMaterial = (() => {
    const { n = "" } = this.keys.publicKey.export({ format: "jwk" });
    const modulus = BigInt(`0x${Buffer.from(n, "base64url").toString("hex")}`);
    const rSquared = (1n << BigInt(KEY_BITS * 2)) % modulus;

    return Buffer.concat([
      littleEndian(modulus, NUMBER_BYTES),
      littleEndian(65_537n, 4),
      littleEndian(rSquared, NUMBER_BYTES),
      littleEndian(BigInt.asUintN(32, -inverseModWord(modulus)), 4),
    ]);
  })();

  get keyDigest(): string {
    return createHash("sha256").update(this.keyMaterial).digest("hex");
  }

  sign(image: Buffer): Buffer {
    const padding = Buffer.alloc(
      (SECTOR_BYTES - (image.length % SECTOR_BYTES)) % SECTOR_BYTES,
      0xff,
    );
    const signed = Buffer.concat([image, padding]);
    const signature = sign("sha256", signed, {
      key: this.keys.privateKey,
      padding: constants.RSA_PKCS1_PSS_PADDING,
      saltLength: 32,
    });

    const sector = Buffer.alloc(SECTOR_BYTES, 0xff);
    sector.fill(0, 0, BLOCK_BYTES);
    sector.set([0xe7, 0x02, 0, 0]);
    createHash("sha256").update(signed).digest().copy(sector, 4);
    this.keyMaterial.copy(sector, 36);
    Buffer.from(signature).reverse().copy(sector, 812);
    sector.writeUInt32LE(crc32(sector.subarray(0, 1196)), 1196);

    return Buffer.concat([signed, sector]);
  }
}
