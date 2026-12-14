import { describe, expect, it } from "vitest";

import { COUNTRY_CODES } from "./country-codes.ts";

describe("COUNTRY_CODES", () => {
  it("holds the 249 officially assigned codes", () => {
    expect(COUNTRY_CODES).toHaveLength(249);
  });

  it("has no duplicates", () => {
    expect(new Set(COUNTRY_CODES).size).toBe(COUNTRY_CODES.length);
  });

  it("is uppercase and sorted", () => {
    for (const code of COUNTRY_CODES) {
      expect(code).toMatch(/^[A-Z]{2}$/);
    }
    expect([...COUNTRY_CODES].sort()).toEqual(COUNTRY_CODES);
  });

  it.each(["en", "nl", "de"])("has a name for every code in %s", (locale) => {
    const names = new Intl.DisplayNames([locale], { type: "region" });
    const unnamed = COUNTRY_CODES.filter((code) => names.of(code) === code);
    expect(unnamed).toEqual([]);
  });
});
