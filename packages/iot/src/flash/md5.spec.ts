import { describe, expect, it } from "vitest";

import { Md5 } from "./md5.ts";

const bytes = (text: string) => new TextEncoder().encode(text);

describe("Md5", () => {
  it("matches the RFC 1321 test suite", () => {
    expect(Md5.hex(bytes(""))).toBe("d41d8cd98f00b204e9800998ecf8427e");
    expect(Md5.hex(bytes("a"))).toBe("0cc175b9c0f1b6a831c399e269772661");
    expect(Md5.hex(bytes("abc"))).toBe("900150983cd24fb0d6963f7d28e17f72");
    expect(Md5.hex(bytes("message digest"))).toBe("f96b697d7cb7938d525a2f31aaf161d0");
    expect(Md5.hex(bytes("abcdefghijklmnopqrstuvwxyz"))).toBe("c3fcd3d76192e4007dfb496cca67e13b");
    expect(
      Md5.hex(
        bytes("12345678901234567890123456789012345678901234567890123456789012345678901234567890"),
      ),
    ).toBe("57edf4a22be3c955ac49da2e2107b67a");
  });

  it("handles inputs that end exactly at and just past a block's length field", () => {
    expect(Md5.hex(new Uint8Array(55))).toBe("c9ea3314b91c9fd4e38f9432064fd1f2");
    expect(Md5.hex(new Uint8Array(56))).toBe("e3c4dd21a9171fd39d208efa09bf7883");
    expect(Md5.hex(new Uint8Array(64))).toBe("3b5d3c7d207e37dceeedd301e35e2e58");
  });
});
