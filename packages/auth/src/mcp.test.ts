import { describe, expect, it, vi } from "vitest";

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
      localApp: "https://api.openjii.org/.well-known/oauth-local-app.json",
      loginPage: "https://openjii.org/login",
      consentPage: "https://openjii.org/oauth/consent",
    });
  });

  it("uses the local backend and web app when no origin is configured", () => {
    expect(oauthAddresses(undefined, undefined)).toEqual({
      issuer: "http://localhost:3020/api/v1/auth",
      resource: "http://localhost:3020/mcp",
      localApp: "http://localhost:3020/.well-known/oauth-local-app.json",
      loginPage: "http://localhost:3000/login",
      consentPage: "http://localhost:3000/oauth/consent",
    });
  });
});

describe("MCP permission discovery", () => {
  it.each([
    [undefined, false],
    ["1", false],
    ["true", true],
    ["false", false],
  ] as const)(
    "advertises optional writes with AGENT_WRITES_ENABLED=%s",
    async (setting, enabled) => {
      vi.stubEnv("AGENT_WRITES_ENABLED", setting);
      vi.resetModules();
      try {
        const { defaultOAuthScopes, mcpScopesSupported, oauthScopes, MCP_SCOPES } = await import(
          "./mcp.ts"
        );
        expect(mcpScopesSupported.includes(MCP_SCOPES.write)).toBe(enabled);
        expect(oauthScopes.includes(MCP_SCOPES.write)).toBe(enabled);
        expect(mcpScopesSupported.includes("openjii:api:read")).toBe(true);
        expect(mcpScopesSupported.includes("openjii:api:write")).toBe(enabled);
        expect(defaultOAuthScopes).toEqual(["openid", "offline_access", MCP_SCOPES.read]);
        expect(defaultOAuthScopes).not.toContain(MCP_SCOPES.write);
      } finally {
        vi.unstubAllEnvs();
        vi.resetModules();
      }
    },
  );
});
