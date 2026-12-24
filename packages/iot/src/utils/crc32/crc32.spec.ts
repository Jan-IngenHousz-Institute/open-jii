import { describe, expect, it } from "vitest";

import { crc32Bytes } from "./crc32.ts";

describe("crc32Bytes", () => {
  it("matches the CRC-32 check value and zlib's empty checksum", () => {
    expect(crc32Bytes(new TextEncoder().encode("123456789"))).toBe(0xcbf43926);
    expect(crc32Bytes(new Uint8Array())).toBe(0);
  });
});
