import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import type * as Mcp from "./mcp.ts";

vi.mock("better-auth/adapters/drizzle", async () => {
  const { memoryAdapter } = await import("better-auth/adapters/memory");
  return { drizzleAdapter: () => memoryAdapter({}) };
});

describe.each(["https://api.openjii.org", "https://api.openjii.org/"])(
  "OAuth addresses for the API origin %s",
  (apiUrl) => {
    let mcp: typeof Mcp;
    let authBaseURL: string;

    beforeAll(async () => {
      vi.resetModules();
      vi.stubEnv("NEXT_PUBLIC_API_URL", apiUrl);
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
  },
);
