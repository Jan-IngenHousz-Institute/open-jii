import { createHash } from "node:crypto";

const HEADER_BYTES = 24;
const SEGMENT_HEADER_BYTES = 8;
const DESCRIPTOR_MAGIC = 0xabcd5432;
const CHECKSUM_SEED = 0xef;

/** A small ESP32-S3 application image that holds a version and no program. Unsigned. */
export function buildExampleImage(version: string, manifest: Buffer = Buffer.alloc(0)): Buffer {
  const segment = Buffer.alloc(4096);
  segment.writeUInt32LE(DESCRIPTOR_MAGIC, 0);
  segment.write(version, 16, 32, "latin1");
  manifest.copy(segment, 256);

  const header = Buffer.alloc(HEADER_BYTES + SEGMENT_HEADER_BYTES);
  header.set([0xe9, 1]);
  header.writeUInt16LE(9, 12);
  header.writeUInt8(1, 23);
  header.writeUInt32LE(segment.length, HEADER_BYTES + 4);

  const content = Buffer.concat([header, segment]);
  const body = Buffer.concat([content, Buffer.alloc(16 - (content.length % 16))]);
  body[body.length - 1] = segment.reduce((checksum, byte) => checksum ^ byte, CHECKSUM_SEED);

  return Buffer.concat([body, createHash("sha256").update(body).digest()]);
}
