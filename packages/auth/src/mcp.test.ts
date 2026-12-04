import { describe, expect, it } from "vitest";

import { oauthAddresses } from "./mcp.ts";

describe("oauthAddresses", () => {
  it.each([
    ["https://api.openjii.org", "https://openjii.org"],
    ["https://api.openjii.org/", "https://openjii.org/"],
    ["https://api.openjii.org///", "https://openjii.org///"],
    [`https://api.openjii.org${"/".repeat(100_000)}`, `https://openjii.org${"/".repeat(100_000)}`],
  ])("builds the OAuth addresses for %s and %s", (apiUrl, webUrl) => {
    expect(oauthAddresses(apiUrl, webUrl)).toEqual({
      issuer: "https://api.openjii.org/api/v1/auth",
      resource: "https://api.openjii.org/mcp",
      loginPage: "https://openjii.org/login",
      consentPage: "https://openjii.org/oauth/consent",
    });
  });

  it("uses the local backend and web app when no origin is configured", () => {
    expect(oauthAddresses(undefined, undefined)).toEqual({
      issuer: "http://localhost:3020/api/v1/auth",
      resource: "http://localhost:3020/mcp",
      loginPage: "http://localhost:3000/login",
      consentPage: "http://localhost:3000/oauth/consent",
    });
  });
});
