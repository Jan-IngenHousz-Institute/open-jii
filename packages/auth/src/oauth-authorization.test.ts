import type { BetterAuthOptions } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import type * as Database from "@repo/database";

import { authSchema } from "./options.ts";
import type * as Server from "./server.ts";

const { tables } = vi.hoisted(() => {
  const tables: Record<string, Record<string, unknown>[]> = {};
  return { tables };
});

vi.mock("better-auth/adapters/drizzle", () => ({
  // Postgres supplies UUID defaults. The memory adapter supplies them in its place.
  drizzleAdapter: () => (options: BetterAuthOptions) => ({
    ...memoryAdapter(tables)({
      ...options,
      advanced: { ...options.advanced, database: { generateId: "uuid" } },
    }),
    id: "drizzle",
  }),
}));

vi.mock("@repo/database", async (importOriginal) => ({
  ...(await importOriginal<typeof Database>()),
  ensurePersonalOrganization: vi.fn(),
}));

const webOrigin = "http://localhost:3000";
const authUrl = "http://localhost:3020/api/v1/auth";
const clientId = "research-app";
const redirectUri = "https://research-app.example/callback";
const defaultScope = "openid offline_access openjii:read";
let auth: typeof Server.auth;

function authorize(query: URLSearchParams, method: "GET" | "POST") {
  const headers = { origin: webOrigin, accept: "text/html", "sec-fetch-mode": "navigate" };
  return auth.handler(
    method === "GET"
      ? new Request(`${authUrl}/oauth2/authorize?${query}`, { headers })
      : new Request(`${authUrl}/oauth2/authorize`, { method, headers, body: query }),
  );
}

function authorizationQuery(scope?: string | string[]) {
  const query = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    code_challenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
    code_challenge_method: "S256",
    state: "state",
  });
  for (const value of [scope ?? []].flat()) query.append("scope", value);
  return query;
}

async function signIn() {
  const email = "oauth-privileges@example.com";
  await auth.api.sendVerificationOTP({ body: { email, type: "sign-in" } });
  const { otp } = await auth.api.getVerificationOTP({ query: { email, type: "sign-in" } });
  if (!otp) throw new Error("Missing test sign-in code.");
  const response = await auth.api.signInEmailOTP({ body: { email, otp }, asResponse: true });
  const cookie = response.headers
    .getSetCookie()
    .map((entry) => entry.split(";", 1)[0])
    .join("; ");
  return new Headers({ cookie, origin: webOrigin });
}

beforeAll(async () => {
  vi.resetModules();
  vi.stubEnv("NODE_ENV", "development");
  vi.stubEnv("ENVIRONMENT_PREFIX", "dev");
  vi.stubEnv("NEXT_PUBLIC_BASE_URL", webOrigin);
  vi.stubEnv("NEXT_PUBLIC_API_URL", "http://localhost:3020");
  vi.stubEnv("AUTH_SECRET", "test-only-oauth-authorization-0123456789abcdef");
  vi.stubEnv("AUTH_EMAIL_SERVER", undefined);
  for (const model of [...Object.keys(authSchema), "rateLimit"]) tables[model] = [];
  auth = (await import("./server.ts")).auth;
  const now = new Date();
  tables.oauthClient.push({
    id: "client-row",
    clientId,
    name: "Research app",
    redirectUris: [redirectUri],
    tokenEndpointAuthMethod: "none",
    grantTypes: ["authorization_code", "refresh_token"],
    responseTypes: ["code"],
    requirePKCE: true,
    scopes: ["openid", "profile", "offline_access", "openjii:read", "openjii:write"],
    createdAt: now,
    updatedAt: now,
  });
}, 30_000);

afterAll(() => vi.unstubAllEnvs());

describe("OAuth authorization requests", () => {
  it.each([
    ["no scope", undefined, defaultScope],
    ["an empty scope", "", defaultScope],
    ["a whitespace-only scope", " \t ", defaultScope],
    ["an explicit scope", "openid openjii:read openjii:write", "openid openjii:read openjii:write"],
  ])(
    "asks a signed-out researcher to sign in for %s with the right scope",
    async (_, scope, expected) => {
      for (const method of ["GET", "POST"] as const) {
        const response = await authorize(authorizationQuery(scope), method);
        expect(response.status, method).toBe(302);
        const location = new URL(response.headers.get("location") ?? "");
        expect(`${location.origin}${location.pathname}`, method).toBe(`${webOrigin}/login`);
        expect(location.searchParams.get("scope"), method).toBe(expected);
      }
    },
  );

  it("leaves a repeated scope to the provider", async () => {
    const scope = ["openid", "openjii:read"];
    const refused = new URL(
      (await authorize(authorizationQuery(scope), "GET")).headers.get("location") ?? "",
    );
    expect(`${refused.origin}${refused.pathname}`).toBe(redirectUri);
    expect(refused.searchParams.get("error")).toBe("invalid_request");
    const form = new URL(
      (await authorize(authorizationQuery(scope), "POST")).headers.get("location") ?? "",
    );
    expect(form.searchParams.get("scope")).not.toBe(defaultScope);
  });
});

describe("OAuth client and resource management", () => {
  it("refuses a signed-in researcher who creates an app or a resource", async () => {
    const headers = await signIn();
    expect((await auth.api.getSession({ headers }))?.user.email).toBe(
      "oauth-privileges@example.com",
    );
    const resources = tables.oauthResource.length;

    await expect(
      auth.api.createOAuthClient({ headers, body: { redirect_uris: [redirectUri] } }),
    ).rejects.toMatchObject({ status: "UNAUTHORIZED" });
    await expect(
      auth.api.adminCreateOAuthResource({
        headers,
        body: { identifier: "https://api.example.org/data" },
      }),
    ).rejects.toMatchObject({ status: "UNAUTHORIZED" });
    expect(tables.oauthClient).toHaveLength(1);
    expect(tables.oauthResource.length).toBe(resources);
  });
});
