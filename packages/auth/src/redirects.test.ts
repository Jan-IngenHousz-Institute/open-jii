import { describe, expect, it } from "vitest";

import { getAuthRedirectUrl, getSiblingAppOrigins, resolveAuthCallback } from "./redirects.ts";

const settings = { baseUrl: "https://openjii.org", environment: "prod" };

describe("auth redirect responses", () => {
  it.each(["", "javascript:void(0)", "data:text/plain,return", "vbscript:stop"])(
    "refuses the redirect address %s",
    (url) => {
      expect(getAuthRedirectUrl({ redirect: true, url })).toBeUndefined();
    },
  );

  it.each(["/platform", "https://openjii.org/platform", "com.example.notebook:/callback"])(
    "keeps the redirect address %s",
    (url) => {
      expect(getAuthRedirectUrl({ redirect: true, url })).toBe(url);
    },
  );
});

describe("auth return addresses", () => {
  it.each([
    "/platform/experiments?tab=shared#recent",
    "/en-US/platform",
    "HTTPS://lab.openjii.org/login/openjii",
    "https://openjii.org/platform",
    "https://lab.openjii.org/login/openjii?redirect=%2Finstruments#next",
  ])("keeps the approved address %s", (url) => {
    expect(resolveAuthCallback(url, settings)).toBe(
      url.startsWith("HTTPS:") ? new URL(url).href : url,
    );
  });

  it.each([
    undefined,
    "",
    "https://example.com",
    "https://equipment.openjii.org/login/openjii",
    "https://openjii.org//example.com",
    "//example.com",
    "/..//example.com",
    "https://lab.openjii.org.example.com",
    "https://lab.openjii.org:444",
    "http://lab.openjii.org",
    "https://user@lab.openjii.org",
    "javascript:alert(1)",
    "data:text/html,test",
    "openjii://platform",
    "platform",
    "https:lab.openjii.org",
    "https://lab.openjii.org\\@example.com",
    "/\\example.com",
    "/\n/example.com",
    " https://lab.openjii.org",
    "http://localhost:3100/login/openjii",
    "https://[",
  ])("falls back to the platform for %s", (url) => {
    expect(resolveAuthCallback(url, settings)).toBe("/platform");
  });

  it.each([
    ["dev", "https://lab.dev.openjii.org", "http://localhost:3100"],
    ["local", "http://localhost:3100", "https://lab.dev.openjii.org"],
    ["prod", "https://lab.openjii.org", "https://lab.dev.openjii.org"],
  ])("returns only to the matching Lab in %s", (environment, allowed, denied) => {
    const config = { ...settings, environment };
    const callback = `${allowed}/login/openjii?returnTo=%2Fdevices`;
    expect(resolveAuthCallback(callback, config)).toBe(callback);
    expect(resolveAuthCallback(denied, config)).toBe("/platform");
  });

  it.each(["dev", "local"])("refuses production Lab in %s", (environment) => {
    expect(
      resolveAuthCallback("https://lab.openjii.org/login/openjii", {
        ...settings,
        environment,
      }),
    ).toBe("/platform");
  });

  it("keeps the production sibling allowlist explicit and refuses unknown environments", () => {
    expect(getSiblingAppOrigins("prod")).toEqual(["https://lab.openjii.org"]);
    expect(getSiblingAppOrigins("unknown")).toEqual([]);
    expect(
      resolveAuthCallback("https://lab.openjii.org", { ...settings, environment: "unknown" }),
    ).toBe("/platform");
  });
});
