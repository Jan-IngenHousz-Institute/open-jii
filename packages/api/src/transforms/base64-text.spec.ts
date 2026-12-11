import { describe, expect, it } from "vitest";

import { decodeBase64Text } from "./base64-text.ts";

const utf8Base64 = (text: string) => Buffer.from(text, "utf8").toString("base64");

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
