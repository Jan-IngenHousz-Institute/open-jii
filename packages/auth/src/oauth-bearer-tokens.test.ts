import { describe, expect, it } from "vitest";

import { bearerTokensOnly, withoutKeyBoundTokens } from "./oauth-bearer-tokens.ts";

const headers = { "content-type": "application/json", "cache-control": "public, max-age=15" };
const authUrl = "http://localhost:3020/api/v1/auth";

function notForwarded(): never {
  throw new Error("The request reached the provider");
}

const tokenForm = "grant_type=refresh_token&refresh_token=token&client_id=research-app";

function tokenRequest(headers: Record<string, string> = {}) {
  return new Request(`${authUrl}/oauth2/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", ...headers },
    body: tokenForm,
  });
}

describe("bearerTokensOnly", () => {
  it.each([
    ["a DPoP proof", "eyJ0eXAiOiJkcG9wK2p3dCJ9.eyJodG0iOiJQT1NUIn0.c2lnbmF0dXJl"],
    ["a malformed DPoP proof", "not-a-proof"],
  ])("hands on a token request with %s as a plain one", async (_, proof) => {
    const handled = await bearerTokensOnly(tokenRequest({ DPoP: proof }), notForwarded);
    if (!handled || !("request" in handled)) throw new Error("The token request was not handed on");

    expect(handled.request.headers.has("dpop")).toBe(false);
    expect(handled.request.method).toBe("POST");
    expect(handled.request.url).toBe(`${authUrl}/oauth2/token`);
    expect(handled.request.headers.get("content-type")).toBe("application/x-www-form-urlencoded");
    expect(await handled.request.text()).toBe(tokenForm);
  });

  it.each([
    ["a token request without a proof", tokenRequest()],
    [
      "another endpoint with a proof",
      new Request(`${authUrl}/oauth2/userinfo`, { headers: { DPoP: "proof" } }),
    ],
  ])("leaves %s as it is", async (_, request) => {
    expect(await bearerTokensOnly(request, notForwarded)).toBeUndefined();
  });

  it("hands on an authorization request without dpop_jkt in its query", async () => {
    const query = "client_id=research-app&response_type=code&scope=openid";
    const handled = await bearerTokensOnly(
      new Request(`${authUrl}/oauth2/authorize?${query}&dpop_jkt=${"a".repeat(43)}`, {
        headers: { accept: "text/html" },
      }),
      notForwarded,
    );
    if (!handled || !("request" in handled)) throw new Error("The request was not handed on");

    expect(handled.request.method).toBe("GET");
    expect(handled.request.url).toBe(`${authUrl}/oauth2/authorize?${query}`);
    expect(handled.request.headers.get("accept")).toBe("text/html");
  });

  it("hands on an authorization form without dpop_jkt", async () => {
    const form = "client_id=research-app&response_type=code&scope=openid";
    const handled = await bearerTokensOnly(
      new Request(`${authUrl}/oauth2/authorize`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: `${form}&dpop_jkt=${"a".repeat(43)}`,
      }),
      notForwarded,
    );
    if (!handled || !("request" in handled)) throw new Error("The request was not handed on");

    expect(handled.request.method).toBe("POST");
    expect(handled.request.headers.get("content-type")).toBe("application/x-www-form-urlencoded");
    expect(await handled.request.text()).toBe(form);
  });

  it.each([
    ["GET", new Request(`${authUrl}/oauth2/authorize?client_id=research-app`)],
    [
      "POST",
      new Request(`${authUrl}/oauth2/authorize`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: "client_id=research-app",
      }),
    ],
  ])("leaves a %s authorization request without dpop_jkt as it is", async (_, request) => {
    expect(await bearerTokensOnly(request, notForwarded)).toBeUndefined();
    expect(request.bodyUsed).toBe(false);
  });

  it.each(["oauth-authorization-server", "openid-configuration"])(
    "answers %s discovery with the provider's document without key-bound tokens",
    async (document) => {
      const handled = await bearerTokensOnly(
        new Request(`${authUrl}/.well-known/${document}`),
        () =>
          Promise.resolve({
            response: Response.json(
              { issuer: authUrl, dpop_signing_alg_values_supported: ["ES256"] },
              { headers },
            ),
          }),
      );
      if (!handled || !("response" in handled)) throw new Error("Discovery was not answered");

      expect(handled.response.headers.get("cache-control")).toBe("public, max-age=15");
      expect(await handled.response.json()).toEqual({ issuer: authUrl });
    },
  );

  it.each([
    ["no answer", undefined],
    [
      "a forwarded request",
      { request: new Request(`${authUrl}/.well-known/openid-configuration`) },
    ],
  ])("refuses to serve discovery when the provider gives %s", async (_, answer) => {
    await expect(
      bearerTokensOnly(new Request(`${authUrl}/.well-known/openid-configuration`), () =>
        Promise.resolve(answer),
      ),
    ).rejects.toThrow(
      "The OAuth provider no longer answers /api/v1/auth/.well-known/openid-configuration",
    );
  });
});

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
