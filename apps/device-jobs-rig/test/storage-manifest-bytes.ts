/** The manifest every signed release carries: reads format 1, writes 1, falls back to 1. */
export const FIRST_MANIFEST = Buffer.from(
  "414d425954454d31010020000900000002000000010000000100000000000000",
  "hex",
);

export function manifestBytes(readable: number, written: number, fallback: number): Buffer {
  const bytes = Buffer.from(FIRST_MANIFEST);
  bytes.writeUInt32LE(readable, 16);
  bytes.writeUInt32LE(written, 20);
  bytes.writeUInt32LE(fallback, 24);
  return bytes;
}
