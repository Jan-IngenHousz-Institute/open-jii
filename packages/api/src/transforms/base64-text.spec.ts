import { describe, expect, it } from "vitest";

import { bytesToText, decodeBase64Text } from "./base64-text.ts";

const utf8Base64 = (text: string) => Buffer.from(text, "utf8").toString("base64");

describe("bytesToText", () => {
  it("reads UTF-8 bytes as UTF-8", () => {
    expect(bytesToText(new TextEncoder().encode("#  😀 25°C"))).toBe("#  😀 25°C");
  });

  it("reads bytes that are not UTF-8 as one character per byte, 0x80 to 0x9F included", () => {
    const bytes = Uint8Array.from({ length: 256 }, (_, byte) => byte);
    const text = bytesToText(bytes);

    expect(text).toHaveLength(256);
    expect(Array.from(text, (c) => c.charCodeAt(0))).toEqual(Array.from(bytes));
    expect(bytesToText(Uint8Array.of(0x80, 0x9f))).toBe("\u0080\u009f");
  });

  it("reads empty bytes as an empty string", () => {
    expect(bytesToText(new Uint8Array())).toBe("");
  });
});

describe("decodeBase64Text", () => {
  it.each([
    ["ASCII", "output = {}"],
    ["curly quotes", "print(“hello”)"],
    ["greek mu and superscripts", "flux = 1.0  # μmol·m⁻²·s⁻¹"],
    ["arrow", "a → b"],
    ["emoji", "rocket = 1  # \u{1F680}"],
    ["CJK", "変数 = 42"],
    ["degree", "temp = 25°C"],
  ])("decodes UTF-8 text with %s", (_label, text) => {
    expect(decodeBase64Text(utf8Base64(text))).toBe(text);
  });

  it("decodes Latin-1 text saved by the old btoa path", () => {
    expect(decodeBase64Text(btoa("temp = 25°C"))).toBe("temp = 25°C");
  });

  it("decodes an empty string", () => {
    expect(decodeBase64Text("")).toBe("");
  });

  it("throws on invalid base64", () => {
    expect(() => decodeBase64Text("invalid-base64!")).toThrow();
  });
});
