import { describe, expect, it } from "vitest";

import { isLocalTermsOrigin, termsVersionOf, zTermsVersion } from "./terms-version.ts";

describe("registration terms", () => {
  const sys = { environmentId: "master", id: "terms1", publishedAt: "2026-03-01T10:00:00+01:00" };

  it("distinguishes publication times and languages, independently of client time zones", () => {
    const first = termsVersionOf(sys, "nl-NL");
    expect(first).toBe("master:terms1:nl-NL:2026-03-01T09:00:00.000Z");
    expect(zTermsVersion.parse(first)).toBe(first);
    expect(termsVersionOf(sys, "en-US")).not.toBe(first);
    expect(termsVersionOf({ ...sys, publishedAt: "2026-03-02T09:00:00Z" }, "nl-NL")).not.toBe(
      first,
    );
  });

  it("does not invent a version for missing or invalid publication data", () => {
    expect(termsVersionOf(undefined, "nl-NL")).toBeNull();
    expect(zTermsVersion.safeParse("master:terms1:nl-NL:2026-02-31T09:00:00.000Z").success).toBe(
      false,
    );
    expect(termsVersionOf({ ...sys, publishedAt: null }, "nl-NL")).toBeNull();
    expect(termsVersionOf({ ...sys, publishedAt: "invalid" }, "nl-NL")).toBeNull();
    expect(termsVersionOf({ ...sys, id: "" }, "nl-NL")).toBeNull();
  });

  it("recognizes only loopback hosts for local development", () => {
    expect(isLocalTermsOrigin("http://127.0.0.1:3020")).toBe(true);
    expect(isLocalTermsOrigin("http://localhost:3000")).toBe(true);
    expect(isLocalTermsOrigin("https://localhost.example.com")).toBe(false);
  });
});
