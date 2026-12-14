import { APIError } from "better-auth/api";
import { describe, expect, it } from "vitest";

import { oauthConsentPage, oauthLoginPage } from "./mcp.ts";
import {
  bearerTokensOnly,
  boundTokenRefusal,
  choiceRequiresBoundTokens,
  continuationQuery,
  continuationRequiresBoundTokens,
  requiresBoundTokens,
  verifiedClientId,
  openJiiOAuthDiscovery,
} from "./oauth-bearer-tokens.ts";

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

describe("openJiiOAuthDiscovery", () => {
  it("removes the key-bound token algorithms and keeps the rest of the document", async () => {
    const document = {
      issuer: "https://api.openjii.org/api/v1/auth",
      code_challenge_methods_supported: ["S256"],
    };
    const response = await openJiiOAuthDiscovery(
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
    expect(await openJiiOAuthDiscovery(original)).toBe(original);
  });
});

const signedQuery = "client_id=research-app&scope=openid&exp=1&sig=signature";

const verified = (query: string) => Promise.resolve(query === signedQuery);

function notVerified(): never {
  throw new Error("The signed query was checked");
}

function notLookedUp(): never {
  throw new Error("The app was looked up");
}

function redirectTo(location: string) {
  return new APIError("FOUND", undefined, new Headers({ location }));
}

describe("verifiedClientId", () => {
  it("reads the app from a signed query that verifies", async () => {
    expect(await verifiedClientId(signedQuery, verified)).toBe("research-app");
  });

  it.each([
    ["a signed query that does not verify", "client_id=research-app&sig=forged", verified],
    ["a verified query without an app", "scope=openid&sig=signature", () => Promise.resolve(true)],
  ])("reads no app from %s", async (_, signed, verify) => {
    expect(await verifiedClientId(signed, verify)).toBeUndefined();
  });

  it.each([
    ["no query", undefined],
    ["a value that is not text", ["client_id=research-app"]],
  ])("checks no signature for %s", async (_, signed) => {
    expect(await verifiedClientId(signed, notVerified)).toBeUndefined();
  });
});

describe("continuationQuery", () => {
  const appRedirect = "https://app.example.org/callback";

  it.each([
    ["a redirect to the sign-in page", redirectTo(`${oauthLoginPage}?${signedQuery}`)],
    ["a redirect to the consent page", redirectTo(`${oauthConsentPage}?${signedQuery}`)],
    [
      "the consent page sent as JSON",
      { redirect: true, url: `${oauthConsentPage}?${signedQuery}` },
    ],
  ])("returns the query of %s", (_, answer) => {
    expect(continuationQuery(answer)).toBe(signedQuery);
  });

  it.each([
    ["a redirect to the app with a code", redirectTo(`${appRedirect}?code=abc&state=s`)],
    ["an error for the app in the query", redirectTo(`${appRedirect}?error=access_denied&state=s`)],
    [
      "an error for the app in the fragment",
      { redirect: true, url: `${appRedirect}#error=unsupported_response_type&state=s` },
    ],
    ["the error page", redirectTo(`${authUrl}/error?error=invalid_client`)],
    [
      "a page on another origin with the same path",
      redirectTo(`https://elsewhere.example${new URL(oauthConsentPage).pathname}?${signedQuery}`),
    ],
    ["a thrown error", new APIError("BAD_REQUEST", { error: "invalid_client" })],
    ["a redirect without an address", new APIError("FOUND")],
    ["an address that does not parse", { redirect: true, url: "not a url" }],
    ["no answer", undefined],
  ])("returns nothing for %s", (_, answer) => {
    expect(continuationQuery(answer)).toBeUndefined();
  });
});

describe("requiresBoundTokens", () => {
  it.each([
    ["a stored flag", { dpopBoundAccessTokens: true }],
    ["metadata", { metadata: { dpop_bound_access_tokens: true } }],
    ["metadata stored as text", { metadata: JSON.stringify({ dpop_bound_access_tokens: true }) }],
  ])("recognizes an app that requires bound tokens through %s", (_, client) => {
    expect(requiresBoundTokens(client)).toBe(true);
  });

  it.each([
    ["no stored record", null],
    ["no flag", {}],
    [
      "a false flag",
      { dpopBoundAccessTokens: false, metadata: { dpop_bound_access_tokens: false } },
    ],
    ["metadata that is not JSON", { metadata: "{" }],
    ["a flag that is not true", { metadata: { dpop_bound_access_tokens: "true" } }],
  ])("accepts %s", (_, client) => {
    expect(requiresBoundTokens(client)).toBe(false);
  });
});

const boundQuery = "client_id=bound-app&exp=1&sig=signature";
const bearerQuery = "client_id=bearer-app&exp=1&sig=signature";
const stored = new Map<string, unknown>([
  ["bound-app", { clientId: "bound-app", metadata: { dpop_bound_access_tokens: true } }],
  ["bearer-app", { clientId: "bearer-app", dpopBoundAccessTokens: false }],
]);
const lookup = {
  verifySignedQuery: (query: string) => Promise.resolve(query.endsWith("sig=signature")),
  findClient: (clientId: string) => Promise.resolve(stored.get(clientId) ?? null),
};

describe("choiceRequiresBoundTokens", () => {
  it.each([
    ["a consent answer for an app that requires bound tokens", "/oauth2/consent", boundQuery, true],
    [
      "an account choice for an app that requires bound tokens",
      "/oauth2/continue",
      boundQuery,
      true,
    ],
    ["a consent answer for an app that does not", "/oauth2/consent", bearerQuery, false],
    [
      "a consent answer for an app with no stored record",
      "/oauth2/consent",
      "client_id=unknown-app&sig=signature",
      false,
    ],
  ])("answers for %s", async (_, path, oauthQuery, expected) => {
    const request = { path, body: { accept: true, oauth_query: oauthQuery } };

    expect(await choiceRequiresBoundTokens(request, lookup)).toBe(expected);
  });

  it("looks up no app for a signed query that does not verify", async () => {
    const request = { path: "/oauth2/consent", body: { oauth_query: "client_id=bound-app&sig=x" } };

    expect(await choiceRequiresBoundTokens(request, { ...lookup, findClient: notLookedUp })).toBe(
      false,
    );
  });

  it.each([
    ["an authorization request", { path: "/oauth2/authorize", body: { oauth_query: boundQuery } }],
    ["a consent answer without a body", { path: "/oauth2/consent" }],
    ["a request without a path", { body: { oauth_query: boundQuery } }],
  ])("reads nothing from %s", async (_, request) => {
    expect(
      await choiceRequiresBoundTokens(request, {
        verifySignedQuery: notVerified,
        findClient: notLookedUp,
      }),
    ).toBe(false);
  });
});

describe("continuationRequiresBoundTokens", () => {
  it.each([
    ["the sign-in page", redirectTo(`${oauthLoginPage}?${boundQuery}`), true],
    [
      "the consent page as JSON",
      { redirect: true, url: `${oauthConsentPage}?${boundQuery}` },
      true,
    ],
    [
      "the consent page for an app that does not",
      redirectTo(`${oauthConsentPage}?${bearerQuery}`),
      false,
    ],
    [
      "the consent page with a query that does not verify",
      redirectTo(`${oauthConsentPage}?client_id=bound-app&sig=forged`),
      false,
    ],
  ])("answers for a continuation to %s", async (_, answer, expected) => {
    expect(await continuationRequiresBoundTokens(answer, lookup)).toBe(expected);
  });

  it("reads nothing from a code sent to an app that requires bound tokens", async () => {
    const answer = redirectTo("https://app.example.org/callback?code=abc&client_id=bound-app");

    expect(
      await continuationRequiresBoundTokens(answer, {
        verifySignedQuery: notVerified,
        findClient: notLookedUp,
      }),
    ).toBe(false);
  });
});

describe("boundTokenRefusal", () => {
  it("answers 400 with the invalid client error and the reason", async () => {
    const response = boundTokenRefusal();

    expect(response.status).toBe(400);
    expect(response.headers.get("content-type")).toContain("application/json");
    expect(await response.json()).toEqual({
      error: "invalid_client",
      error_description:
        "This server issues bearer tokens only, and the app's metadata requires bound tokens.",
    });
  });
});
