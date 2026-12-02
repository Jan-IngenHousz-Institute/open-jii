import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import type * as Mcp from "./mcp.ts";

vi.mock("better-auth/adapters/drizzle", async () => {
  const { memoryAdapter } = await import("better-auth/adapters/memory");
  return { drizzleAdapter: () => memoryAdapter({}) };
});

describe.each([
  { apiUrl: "https://api.openjii.org", webUrl: "https://openjii.org" },
  { apiUrl: "https://api.openjii.org/", webUrl: "https://openjii.org/" },
])(
  "OAuth addresses for the API origin $apiUrl and the web origin $webUrl",
  ({ apiUrl, webUrl }) => {
    let mcp: typeof Mcp;
    let authBaseURL: string;

    beforeAll(async () => {
      vi.resetModules();
      vi.stubEnv("NEXT_PUBLIC_API_URL", apiUrl);
      vi.stubEnv("NEXT_PUBLIC_BASE_URL", webUrl);
      vi.stubEnv("AUTH_SECRET", "test-only-oauth-address-0123456789abcdef");
      mcp = await import("./mcp.ts");
      const { auth } = await import("./server.ts");
      authBaseURL = (await auth.$context).baseURL;
    }, 30_000);

    afterAll(() => vi.unstubAllEnvs());

    it("names the issuer Better Auth signs with and the resource on the same origin", () => {
      expect(mcp.mcpIssuer).toBe("https://api.openjii.org/api/v1/auth");
      expect(mcp.mcpIssuer).toBe(authBaseURL);
      expect(mcp.mcpResource).toBe("https://api.openjii.org/mcp");
    });

    it("sends sign-in and consent to the web app's pages", () => {
      expect(mcp.oauthLoginPage).toBe("https://openjii.org/login");
      expect(mcp.oauthConsentPage).toBe("https://openjii.org/oauth/consent");
    });
  },
);

describe("OAuth addresses without configured origins", () => {
  afterAll(() => vi.unstubAllEnvs());

  it("uses the local backend and web app", async () => {
    vi.resetModules();
    vi.stubEnv("NEXT_PUBLIC_API_URL", undefined);
    vi.stubEnv("NEXT_PUBLIC_BASE_URL", undefined);
    const mcp = await import("./mcp.ts");

    expect(mcp.mcpIssuer).toBe("http://localhost:3020/api/v1/auth");
    expect(mcp.mcpResource).toBe("http://localhost:3020/mcp");
    expect(mcp.oauthLoginPage).toBe("http://localhost:3000/login");
    expect(mcp.oauthConsentPage).toBe("http://localhost:3000/oauth/consent");
  });
});
