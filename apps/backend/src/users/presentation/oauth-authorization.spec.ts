import nock from "nock";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { z } from "zod";

import { mcpResource, MCP_SCOPES } from "@repo/auth/mcp";
import type * as AuthServer from "@repo/auth/server";
import {
  and,
  db,
  eq,
  inArray,
  oauthAccessTokens,
  oauthClients,
  oauthRefreshTokens,
  verifications,
} from "@repo/database";

import { TestHarness } from "../../test/test-harness";

const { auth } = await vi.importActual<typeof AuthServer>("@repo/auth/server");
const webOrigin = process.env.NEXT_PUBLIC_BASE_URL ?? "http://localhost:3000";
const redirectUri = "https://research-app.example/callback";
const scopes = ["openid", "offline_access", MCP_SCOPES.read];
const testApp = TestHarness.App;
const clientIds: string[] = [];

const tokenResponse = z.object({
  access_token: z.string(),
  refresh_token: z.string(),
  expires_in: z.number(),
});
const consentsResponse = z.array(z.object({ id: z.string(), clientId: z.string() }));
const redirectResponse = z.object({ url: z.url() });

function hash(value: string) {
  return createHash("sha256").update(value).digest("base64url");
}

function request(path: string, init?: RequestInit) {
  return auth.handler(
    new Request(new URL(`${auth.options.basePath}${path}`, auth.options.baseURL), init),
  );
}

function post(path: string, body: unknown, cookie?: string, method = "POST") {
  return request(path, {
    method,
    headers: {
      ...(cookie ? { cookie } : {}),
      origin: webOrigin,
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
  });
}

async function signIn() {
  const email = `${randomUUID()}@example.com`;
  await auth.api.sendVerificationOTP({ body: { email, type: "sign-in" } });
  const { otp } = await auth.api.getVerificationOTP({ query: { email, type: "sign-in" } });
  if (!otp) throw new Error("No sign-in code was stored");
  const { headers, response } = await auth.api.signInEmailOTP({
    body: { email, otp },
    returnHeaders: true,
  });
  const cookie = headers
    .getSetCookie()
    .map((entry) => entry.split(";", 1)[0])
    .join("; ");
  return { cookie, userId: response.user.id };
}

async function seedClient(overrides: Partial<typeof oauthClients.$inferInsert> = {}) {
  const [client] = await db
    .insert(oauthClients)
    .values({
      clientId: randomUUID(),
      name: "Research app",
      redirectUris: [redirectUri],
      tokenEndpointAuthMethod: "none",
      grantTypes: ["authorization_code", "refresh_token"],
      requirePKCE: true,
      scopes,
      ...overrides,
    })
    .returning();
  clientIds.push(client.clientId);
  return client;
}

async function authorize(clientId: string, cookie: string, resource?: string) {
  const verifier = randomBytes(32).toString("base64url");
  const query = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: scopes.join(" "),
    code_challenge: hash(verifier),
    code_challenge_method: "S256",
    state: randomUUID(),
    ...(resource ? { resource } : {}),
  });
  const response = await request(`/oauth2/authorize?${query}`, {
    headers: { cookie, accept: "text/html", "sec-fetch-mode": "navigate" },
  });
  expect(response.status).toBe(302);
  return { location: new URL(response.headers.get("location") ?? ""), verifier };
}

async function connect(clientId: string, cookie: string, resource?: string) {
  const { location, verifier } = await authorize(clientId, cookie, resource);
  expect(location.pathname).toBe("/oauth/consent");
  const answer = await post(
    "/oauth2/consent",
    { accept: true, oauth_query: location.search.slice(1) },
    cookie,
  );
  expect(answer.status).toBe(200);
  const { url } = redirectResponse.parse(await answer.json());
  const code = new URL(url).searchParams.get("code");
  if (!code) throw new Error("Consent did not issue an authorization code");
  const [{ identifier }] = await db
    .select({ identifier: verifications.identifier })
    .from(verifications)
    .where(eq(verifications.identifier, hash(code)));
  expect(identifier).toBe(hash(code));

  const result = await token({
    client_id: clientId,
    grant_type: "authorization_code",
    redirect_uri: redirectUri,
    code,
    code_verifier: verifier,
    ...(resource ? { resource } : {}),
  });
  expect(result.status).toBe(200);
  return tokenResponse.parse(await result.json());
}

function token(params: Record<string, string>) {
  return request("/oauth2/token", { method: "POST", body: new URLSearchParams(params) });
}

function refresh(clientId: string, refreshToken: string) {
  return token({ client_id: clientId, grant_type: "refresh_token", refresh_token: refreshToken });
}

async function listConsents(cookie: string) {
  const response = await request("/oauth2/get-consents", { headers: { cookie } });
  expect(response.status).toBe(200);
  return consentsResponse.parse(await response.json());
}

beforeAll(async () => {
  await testApp.setup();
});

beforeEach(async () => {
  await testApp.beforeEach();
});

afterEach(async () => {
  await db.delete(oauthClients).where(inArray(oauthClients.clientId, clientIds.splice(0)));
  nock.cleanAll();
  testApp.afterEach();
});

afterAll(async () => {
  await testApp.teardown();
});

describe("OAuth authorization server", () => {
  it("revokes all stored tokens for only the researcher's app and requires consent again", async () => {
    const alice = await signIn();
    const bob = await signIn();
    const { clientId } = await seedClient();
    const otherClient = await seedClient();
    const initial = await connect(clientId, alice.cookie);
    const bobTokens = await connect(clientId, bob.cookie);
    const otherAppTokens = await connect(otherClient.clientId, alice.cookie);
    const [consent] = (await listConsents(alice.cookie)).filter(
      (entry) => entry.clientId === clientId,
    );
    expect((await listConsents(bob.cookie)).map((entry) => entry.clientId)).toEqual([clientId]);

    const accessRows = await db
      .select({ token: oauthAccessTokens.token })
      .from(oauthAccessTokens)
      .where(
        and(eq(oauthAccessTokens.clientId, clientId), eq(oauthAccessTokens.userId, alice.userId)),
      );
    const refreshRows = await db
      .select()
      .from(oauthRefreshTokens)
      .where(
        and(eq(oauthRefreshTokens.clientId, clientId), eq(oauthRefreshTokens.userId, alice.userId)),
      );
    expect(accessRows).toEqual([{ token: hash(initial.access_token) }]);
    expect(refreshRows).toHaveLength(1);
    expect(refreshRows[0].token).toBe(hash(initial.refresh_token));
    expect(refreshRows[0].expiresAt.getTime() - refreshRows[0].createdAt.getTime()).toBe(
      30 * 24 * 60 * 60 * 1_000,
    );
    expect(initial.expires_in).toBe(900);

    expect((await post("/oauth2/delete-consent", { id: consent.id }, bob.cookie)).status).toBe(401);
    const rotated = await refresh(clientId, initial.refresh_token);
    expect(rotated.status).toBe(200);
    const refreshed = tokenResponse.parse(await rotated.json());
    expect((await post("/oauth2/delete-consent", { id: consent.id }, alice.cookie)).status).toBe(
      200,
    );
    expect((await post("/oauth2/delete-consent", { id: consent.id }, alice.cookie)).status).toBe(
      404,
    );

    const refused = await refresh(clientId, refreshed.refresh_token);
    expect(refused.status).toBe(400);
    expect(await refused.json()).toMatchObject({ error: "invalid_grant" });
    expect(
      await db
        .select()
        .from(oauthAccessTokens)
        .where(
          and(eq(oauthAccessTokens.clientId, clientId), eq(oauthAccessTokens.userId, alice.userId)),
        ),
    ).toEqual([]);
    expect(
      await db
        .select()
        .from(oauthRefreshTokens)
        .where(
          and(
            eq(oauthRefreshTokens.clientId, clientId),
            eq(oauthRefreshTokens.userId, alice.userId),
          ),
        ),
    ).toEqual([]);
    expect((await listConsents(alice.cookie)).map((entry) => entry.clientId)).toEqual([
      otherClient.clientId,
    ]);
    expect((await refresh(clientId, bobTokens.refresh_token)).status).toBe(200);
    expect((await refresh(otherClient.clientId, otherAppTokens.refresh_token)).status).toBe(200);
    expect((await authorize(clientId, alice.cookie)).location.pathname).toBe("/oauth/consent");
  });

  it("registers a public client from the maker's metadata and stores no client secret", async () => {
    const { cookie } = await signIn();
    const metadataOrigin = "https://8.8.8.8";
    const clientId = `${metadataOrigin}/oauth/client.json`;
    clientIds.push(clientId);
    const metadata = nock(metadataOrigin)
      .get("/oauth/client.json")
      .reply(200, {
        client_id: clientId,
        client_name: "Research app",
        redirect_uris: [redirectUri],
        token_endpoint_auth_method: "none",
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
        scope: scopes.join(" "),
      });

    const tokens = await connect(clientId, cookie, mcpResource);
    expect(tokens.access_token.split(".")).toHaveLength(3);
    expect(metadata.isDone()).toBe(true);
    const [client] = await db
      .select()
      .from(oauthClients)
      .where(eq(oauthClients.clientId, clientId));
    expect(client).toMatchObject({
      clientSecret: null,
      tokenEndpointAuthMethod: "none",
      userId: null,
    });
  });

  it("refuses every HTTP client mutation even for the client owner", async () => {
    const { cookie, userId } = await signIn();
    const client = await seedClient({
      userId,
      tokenEndpointAuthMethod: "client_secret_post",
      clientSecret: hash("test-client-secret"),
    });
    const clientReference = { client_id: client.clientId };
    const registration = { redirect_uris: [redirectUri], token_endpoint_auth_method: "none" };
    const update = { ...clientReference, update: { client_name: "Changed app" } };
    const refused = [
      ["/oauth2/register", "POST", registration, 403],
      ["/oauth2/create-client", "POST", registration, 401],
      ["/oauth2/update-client", "POST", update, 401],
      ["/oauth2/delete-client", "POST", clientReference, 401],
      ["/oauth2/client/rotate-secret", "POST", clientReference, 401],
      [
        "/oauth2/client/rotate-keys",
        "POST",
        {
          client_assertion: "disabled",
          client_assertion_type: "urn:ietf:params:oauth:client-assertion-type:jwt-bearer",
          jwks: {
            keys: [{ kty: "OKP", crv: "Ed25519", x: randomBytes(32).toString("base64url") }],
          },
        },
        403,
      ],
      ["/admin/oauth2/create-client", "POST", registration, 404],
      ["/admin/oauth2/update-client", "PATCH", update, 404],
      ["/admin/oauth2/resources", "POST", { identifier: mcpResource }, 404],
      ["/admin/oauth2/resources/mcp", "PATCH", { disabled: true }, 404],
      ["/admin/oauth2/resources/mcp", "DELETE", {}, 404],
      [`/admin/oauth2/resources/mcp/clients/${client.clientId}`, "POST", {}, 404],
      [`/admin/oauth2/resources/mcp/clients/${client.clientId}`, "DELETE", {}, 404],
    ] as const;

    for (const [route, method, body, status] of refused) {
      expect((await post(route, body, cookie, method)).status, `${method} ${route}`).toBe(status);
    }
    expect((await post("/oauth2/register", registration)).status).toBe(403);
    expect(await db.select().from(oauthClients)).toEqual([client]);
  });
});
