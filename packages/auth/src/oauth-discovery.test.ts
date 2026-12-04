import { describe, expect, it } from "vitest";

import { withoutKeyBoundTokens } from "./oauth-discovery.ts";

const headers = { "content-type": "application/json", "cache-control": "public, max-age=15" };

describe("withoutKeyBoundTokens", () => {
  it("removes the key-bound token algorithms and keeps the rest of the document", async () => {
    const document = {
      issuer: "https://api.openjii.org/api/v1/auth",
      code_challenge_methods_supported: ["S256"],
    };
    const response = await withoutKeyBoundTokens(
      Response.json(
        { ...document, dpop_signing_alg_values_supported: ["ES256"] },
        { status: 200, headers },
      ),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/json");
    expect(response.headers.get("cache-control")).toBe("public, max-age=15");
    expect(await response.json()).toEqual(document);
  });

  it.each([
    ["a document without the field", Response.json({ issuer: "issuer" }, { headers })],
    ["a body that is not JSON", new Response("Not Found", { status: 404 })],
    ["an empty answer to a HEAD request", new Response(null, { headers })],
    ["a JSON list", Response.json(["dpop_signing_alg_values_supported"], { headers })],
  ])("passes %s through untouched", async (_, original) => {
    expect(await withoutKeyBoundTokens(original)).toBe(original);
  });
});
