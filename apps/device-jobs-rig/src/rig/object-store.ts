import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { crc32 } from "node:zlib";

/** What AWS replaces in a job document when it hands the document to a device. */
export const PRESIGNED_URL_PLACEHOLDER =
  /\$\{aws:iot:s3-presigned-url:https:\/\/s3(?:\.[a-z0-9-]+)?\.amazonaws\.com\/([^/}]+)\/([^}]+)\}/g;

const CHECKSUMS: Partial<Record<string, (body: Buffer) => string>> = {
  sha256: (body) => createHash("sha256").update(body).digest("base64"),
  crc32: (body) => {
    const checksum = Buffer.alloc(4);
    checksum.writeUInt32BE(crc32(body));
    return checksum.toString("base64");
  },
};

export interface StoredObject {
  readonly body: Buffer;
  readonly etag: string;
  readonly contentType: string;
  readonly lastModified: Date;
  /** Base64 checksums by algorithm, as the uploader sent them. */
  readonly checksums: Record<string, string>;
}

/** The images of this run, and the links that let a unit fetch one for a while. */
export class ObjectStore {
  private readonly objects = new Map<string, StoredObject>();
  private readonly secret = randomBytes(32);

  constructor(private readonly downloadUrl: () => string) {}

  /** Returns undefined, and stores nothing, when a checksum does not match the bytes. */
  put(
    path: string,
    body: Buffer,
    contentType: string,
    checksums: Record<string, string>,
  ): StoredObject | undefined {
    const isIntact = Object.entries(checksums).every(
      ([algorithm, expected]) => CHECKSUMS[algorithm]?.(body) === expected,
    );
    if (!isIntact) {
      return undefined;
    }

    const stored = {
      body,
      etag: `"${createHash("md5").update(body).digest("hex")}"`,
      contentType,
      lastModified: new Date(),
      checksums,
    };
    this.objects.set(path, stored);

    return stored;
  }

  static supportsChecksum(algorithm: string): boolean {
    return algorithm in CHECKSUMS;
  }

  get(path: string): StoredObject | undefined {
    return this.objects.get(path);
  }

  /** Replaces each placeholder by a fresh link, whether or not the object exists, as AWS does. */
  resolve(document: string, expiresInSec: number): string {
    return document.replace(
      PRESIGNED_URL_PLACEHOLDER,
      (_placeholder, bucket: string, key: string) => this.link(`${bucket}/${key}`, expiresInSec),
    );
  }

  /** Whether a link's query was signed here for this path and has not run out. */
  admits(path: string, query: URLSearchParams): boolean {
    const expiresAt = query.get("expiresAt") ?? "";
    const signature = Buffer.from(query.get("signature") ?? "", "hex");
    const expected = this.sign(path, expiresAt);

    const isSigned = signature.length === expected.length && timingSafeEqual(signature, expected);
    return isSigned && Date.now() < Number(expiresAt);
  }

  private link(path: string, expiresInSec: number): string {
    const expiresAt = String(Date.now() + expiresInSec * 1000);
    const signature = this.sign(path, expiresAt).toString("hex");
    const query = new URLSearchParams({ expiresAt, signature });

    return `${this.downloadUrl()}/${path}?${query.toString()}`;
  }

  private sign(path: string, expiresAt: string): Buffer {
    return createHmac("sha256", this.secret).update(`${path}\n${expiresAt}`).digest();
  }
}
