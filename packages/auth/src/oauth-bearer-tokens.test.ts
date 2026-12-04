import { APIError } from "better-auth/api";
import { describe, expect, it } from "vitest";

import {
  bearerTokensOnly,
  boundTokenRefusal,
  chosenClientIds,
  isProviderError,
  namesBoundTokenClient,
  requiresBoundTokens,
  withoutKeyBoundTokens,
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

const signedQuery = "client_id=research-app&scope=openid&exp=1&sig=signature";

const verified = (query: string) => Promise.resolve(query === signedQuery);

function notVerified(): never {
  throw new Error("The signed query was checked");
}

describe("chosenClientIds", () => {
  it.each([
    ["an authorization query", { path: "/oauth2/authorize", query: { client_id: "research-app" } }],
    ["an authorization form", { path: "/oauth2/authorize", body: { client_id: "research-app" } }],
    [
      "an authorization resumed after sign-in",
      {
        path: "/oauth2/authorize",
        query: { client_id: "research-app" },
        body: { email: "researcher@example.org", oauth_query: "client_id=other-app" },
      },
    ],
    [
      "a query and a form naming the same app",
      {
        path: "/oauth2/authorize",
        query: { client_id: "research-app" },
        body: { client_id: "research-app" },
      },
    ],
  ])("reads the app from %s", async (_, request) => {
    expect(await chosenClientIds(request, notVerified)).toEqual(["research-app"]);
  });

  it("reads both apps when the query and the form name different ones", async () => {
    const request = {
      path: "/oauth2/authorize",
      query: { client_id: "query-app" },
      body: { client_id: "form-app" },
    };

    expect(await chosenClientIds(request, notVerified)).toEqual(["query-app", "form-app"]);
  });

  it.each([
    [
      "a consent answer",
      { path: "/oauth2/consent", body: { accept: true, oauth_query: signedQuery } },
    ],
    [
      "an account choice",
      { path: "/oauth2/continue", body: { selected: true, oauth_query: signedQuery } },
    ],
  ])("reads the app from the verified signed query of %s", async (_, request) => {
    expect(await chosenClientIds(request, verified)).toEqual(["research-app"]);
  });

  it.each([
    ["a signed query that does not verify", "client_id=research-app&sig=forged", verified],
    [
      "a verified signed query without an app",
      "scope=openid&sig=signature",
      () => Promise.resolve(true),
    ],
  ])("reads no app from %s", async (_, oauthQuery, verify) => {
    const request = { path: "/oauth2/consent", body: { accept: true, oauth_query: oauthQuery } };

    expect(await chosenClientIds(request, verify)).toEqual([]);
  });

  it.each([
    ["a repeated client_id", { path: "/oauth2/authorize", query: { client_id: ["a", "b"] } }],
    [
      "a consent answer without a signed query",
      { path: "/oauth2/consent", body: { accept: true } },
    ],
    ["a consent answer without a body", { path: "/oauth2/consent" }],
    ["another endpoint", { path: "/oauth2/token", body: { client_id: "research-app" } }],
    ["a request without a path", { body: { client_id: "research-app" } }],
  ])("reads no app from %s without checking a signature", async (_, request) => {
    expect(await chosenClientIds(request, notVerified)).toEqual([]);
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

describe("namesBoundTokenClient", () => {
  const stored = new Map<string, unknown>([
    ["bound-app", { clientId: "bound-app", metadata: { dpop_bound_access_tokens: true } }],
    ["bearer-app", { clientId: "bearer-app", dpopBoundAccessTokens: false }],
  ]);
  const findClient = (clientId: string) => Promise.resolve(stored.get(clientId) ?? null);

  it.each([
    ["names a stored app that requires bound tokens", { client_id: "bound-app" }, {}, true],
    ["names a stored app that does not", { client_id: "bearer-app" }, {}, false],
    ["names an app with no stored record", { client_id: "unknown-app" }, {}, false],
    [
      "names a bound-token app in its form beside a bearer app in its query",
      { client_id: "bearer-app" },
      { client_id: "bound-app" },
      true,
    ],
  ])("answers whether an authorization request %s", async (_, query, body, expected) => {
    const request = { path: "/oauth2/authorize", query, body };

    expect(
      await namesBoundTokenClient(request, { verifySignedQuery: notVerified, findClient }),
    ).toBe(expected);
  });

  it("looks up no app for a consent answer whose signed query does not verify", async () => {
    const request = {
      path: "/oauth2/consent",
      body: { accept: true, oauth_query: "client_id=bound-app&sig=forged" },
    };
    const notLookedUp = (): never => {
      throw new Error("The app was looked up");
    };

    expect(
      await namesBoundTokenClient(request, {
        verifySignedQuery: () => Promise.resolve(false),
        findClient: notLookedUp,
      }),
    ).toBe(false);
  });
});

describe("isProviderError", () => {
  const appRedirect = "https://app.example.org/callback";
  const errorPage = `${authUrl}/error?error=invalid_client&error_description=client+not+found`;
  const signedPage =
    "http://localhost:3000/en/oauth/consent?client_id=research-app&error=x&exp=1&sig=signature";

  function redirectTo(location: string) {
    return new APIError("FOUND", undefined, new Headers({ location }));
  }

  it.each([
    ["a thrown error", new APIError("BAD_REQUEST", { error: "invalid_client" })],
    ["a redirect to the error page", redirectTo(errorPage)],
    ["an error sent back to the app", redirectTo(`${appRedirect}?error=access_denied&state=s`)],
    [
      "an error sent back to the app as JSON",
      { redirect: true, url: `${appRedirect}?error=invalid_scope&state=s` },
    ],
  ])("recognizes %s", (_, answer) => {
    expect(isProviderError(answer)).toBe(true);
  });

  it.each([
    ["a redirect with a code", redirectTo(`${appRedirect}?code=abc&state=s`)],
    ["a code sent as JSON", { redirect: true, url: `${appRedirect}?code=abc&error=x` }],
    ["a signed page that carries an error parameter", redirectTo(signedPage)],
    ["a redirect without an address", new APIError("FOUND")],
    ["an address that does not parse", { redirect: true, url: "not a url" }],
    ["no answer", undefined],
  ])("does not take %s for an error", (_, answer) => {
    expect(isProviderError(answer)).toBe(false);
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
