import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { Logger } from "@nestjs/common";
import { connectMcpClient } from "@nestjs/mcp/testing";
import { Test } from "@nestjs/testing";
import { AuthModule as BetterAuthModule } from "@thallesp/nestjs-better-auth";
import type { BetterAuthOptions } from "better-auth";
import { createAuthMiddleware } from "better-auth/api";
import { toNodeHandler } from "better-auth/node";
import nock from "nock";
import { createHash, createPublicKey, randomBytes, randomUUID, verify } from "node:crypto";
import { createServer, request as httpRequest } from "node:http";
import type { Server } from "node:http";
import { syncBuiltinESMExports } from "node:module";
import { z } from "zod";

import { FEATURE_FLAGS } from "@repo/analytics";
import { zWhoAmIOutput } from "@repo/api/domains/user/user.tools.schema";
import {
  agentWritesEnabled,
  mcpIssuer,
  mcpResource,
  MCP_SCOPES,
  oauthLoginPage,
} from "@repo/auth/mcp";
import type * as AuthServer from "@repo/auth/server";
import {
  agentWrites,
  and,
  createSecondaryDatabase,
  db,
  eq,
  inArray,
  like,
  notifications,
  notificationPreferences,
  oauthAccessTokens,
  oauthClientResources,
  oauthClients,
  oauthConsents,
  oauthRefreshTokens,
  oauthResources,
  profiles,
  sql,
  verifications,
  workbooks,
} from "@repo/database";
import { TOOL_REGISTRY } from "@repo/mcp/tool-registry";

import { createDpopProofSigner } from "../../../scripts/dpop-proof.mts";
import { AgentChangeStore } from "../../agent-changes/agent-change-store.service";
import { InternalOperationDispatch } from "../../mcp/internal-operation-dispatch";
import { MCP_PATH } from "../../mcp/mcp-routes";
import { NotificationDispatchService } from "../../notifications/application/services/notification-dispatch.service";
import { NotificationOutboxWorker } from "../../notifications/application/services/notification-outbox.worker";
import { queuedDeliveriesFor } from "../../test/notification-deliveries";
import type { ReceivedMail } from "../../test/notification-smtp";
import { withNotificationSmtp } from "../../test/notification-smtp";
import { startPostHogFlagReceiver } from "../../test/posthog-flag-receiver";
import { TestHarness } from "../../test/test-harness";
import { DeleteUserUseCase } from "../application/use-cases/delete-user/delete-user";
import { NotifyAppConnectionUseCase } from "../application/use-cases/notify-app-connection/notify-app-connection";
import { AppConnectionRepository } from "../core/repositories/app-connection.repository";
import { AppConnectionAuthHook } from "./hooks/app-connection-auth.hook";

nock.disableNetConnect();
nock.enableNetConnect(/^(localhost|127\.0\.0\.1):\d+$/);
syncBuiltinESMExports();
const { auth } = await vi.importActual<typeof AuthServer>("@repo/auth/server");
const webOrigin = process.env.NEXT_PUBLIC_BASE_URL ?? "http://localhost:3000";
const redirectUri = "https://research-app.example/callback";
const scopes = ["openid", "offline_access", MCP_SCOPES.read];
const testApp = TestHarness.App;
let postHog: Awaited<ReturnType<typeof startPostHogFlagReceiver>>;
const received: ReceivedMail[] = [];
const clientIds: string[] = [];

const tokenResponse = z.object({
  access_token: z.string(),
  refresh_token: z.string(),
  expires_in: z.number(),
  scope: z.string(),
});
const consentsResponse = z.array(z.object({ id: z.string(), clientId: z.string() }));
const redirectResponse = z.object({ url: z.url() });

const signingKeys = z.object({
  keys: z.array(z.object({ kid: z.string(), kty: z.string(), n: z.string(), e: z.string() })),
});
const tokenHeader = z.object({ alg: z.string(), kid: z.string() });
const tokenClaims = z.object({
  iss: z.string(),
  aud: z.union([z.string(), z.array(z.string())]),
  iat: z.number(),
  exp: z.number(),
});

function tokenPart(token: string, index: 0 | 1): unknown {
  return JSON.parse(Buffer.from(token.split(".")[index], "base64url").toString());
}

function accessTokenScope(token: string) {
  const [, payload] = token.split(".");
  const claims: unknown = JSON.parse(Buffer.from(payload, "base64url").toString());
  return z.object({ scope: z.string() }).parse(claims).scope;
}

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
  return { cookie, userId: response.user.id, email };
}

function holdRequest() {
  let release!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { pending, release };
}

async function signInResearcher() {
  const researcher = await signIn();
  await db.insert(profiles).values({
    userId: researcher.userId,
    firstName: "Alice",
    lastName: "Researcher",
    activated: true,
  });
  return researcher;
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

interface AuthorizationOptions {
  resource?: string;
  scope?: string | null;
  prompt?: "consent";
}

function authorizationParameters(
  clientId: string,
  { resource, scope = scopes.join(" "), prompt }: AuthorizationOptions = {},
) {
  const verifier = randomBytes(32).toString("base64url");
  const query = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    ...(scope === null ? {} : { scope }),
    code_challenge: hash(verifier),
    code_challenge_method: "S256",
    state: randomUUID(),
    ...(resource ? { resource } : {}),
    ...(prompt ? { prompt } : {}),
  });
  return { query, verifier };
}

function requestAuthorization(
  query: URLSearchParams,
  method: "GET" | "POST",
  headers: HeadersInit,
) {
  return method === "GET"
    ? request(`/oauth2/authorize?${query}`, { headers })
    : request("/oauth2/authorize", { method, headers, body: query });
}

async function authorize(clientId: string, cookie: string, options: AuthorizationOptions = {}) {
  const { query, verifier } = authorizationParameters(clientId, options);
  const response = await requestAuthorization(query, "GET", {
    cookie,
    origin: webOrigin,
    accept: "text/html",
    "sec-fetch-mode": "navigate",
  });
  expect(response.status).toBe(302);
  return { location: new URL(response.headers.get("location") ?? ""), verifier };
}

async function approve(location: URL, cookie: string) {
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
  return code;
}

function exchange(clientId: string, code: string, verifier: string, resource?: string) {
  return token({
    client_id: clientId,
    grant_type: "authorization_code",
    redirect_uri: redirectUri,
    code,
    code_verifier: verifier,
    ...(resource ? { resource } : {}),
  });
}

async function connect(clientId: string, cookie: string) {
  const { location, verifier } = await authorize(clientId, cookie);
  const code = await approve(location, cookie);
  const [{ identifier }] = await db
    .select({ identifier: verifications.identifier })
    .from(verifications)
    .where(eq(verifications.identifier, hash(code)));
  expect(identifier).toBe(hash(code));

  const result = await exchange(clientId, code, verifier);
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

aroundAll((runSuite) => withNotificationSmtp(received, runSuite));

beforeAll(async () => {
  postHog = await startPostHogFlagReceiver(() => ({ [FEATURE_FLAGS.EXTERNAL_AGENT_ACCESS]: true }));
  vi.stubEnv("POSTHOG_KEY", "phc_test");
  vi.stubEnv("POSTHOG_HOST", postHog.origin);
  await testApp.setup({ useProductionBodyParser: true });
});

beforeEach(async () => {
  received.length = 0;
  await testApp.beforeEach();
});

afterEach(async () => {
  await db.delete(oauthClients).where(inArray(oauthClients.clientId, clientIds.splice(0)));
  nock.cleanAll();
  testApp.afterEach();
});

afterAll(async () => {
  try {
    await testApp.teardown();
  } finally {
    vi.unstubAllEnvs();
    await postHog.close();
    nock.enableNetConnect();
  }
});

describe("OAuth authorization server", () => {
  it.each([
    ["claims", JSON.stringify({ userinfo: { name: null } })],
    ["prompt", "create"],
    ["prompt", "select_account"],
  ])("rejects an unsupported %s request before sign-in", async (name, value) => {
    const { clientId } = await seedClient();
    const { query } = authorizationParameters(clientId);
    query.set(name, value);

    for (const method of ["GET", "POST"] as const) {
      const response = await requestAuthorization(query, method, { origin: webOrigin });
      expect(response.status).toBe(400);
      expect(response.headers.has("location")).toBe(false);
      expect(await response.json()).toMatchObject({ error: "invalid_request" });
    }
  });

  it("shows effective permissions without removing stored write consent when writes are disabled", async () => {
    const { userId, cookie } = await signIn();
    const { clientId } = await seedClient();
    const granted = [...scopes, MCP_SCOPES.write];
    await db.insert(oauthConsents).values({
      userId,
      clientId,
      scopes: granted,
      resources: [mcpResource],
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    const result = await request("/oauth2/get-consents", { headers: { cookie } });
    expect(await result.json()).toMatchObject([
      { clientId, scopes: agentWritesEnabled ? granted : scopes },
    ]);
    const [stored] = await db
      .select()
      .from(oauthConsents)
      .where(eq(oauthConsents.clientId, clientId));
    expect(stored.scopes).toEqual(granted);
  });

  async function writableApp() {
    const { userId, cookie } = await signInResearcher();
    const requested = [...scopes, MCP_SCOPES.write];
    const { clientId } = await seedClient({ scopes: requested });
    await db.insert(oauthClientResources).values({ clientId, resourceId: mcpResource });
    const workbook = await testApp.createWorkbook({
      createdBy: userId,
      name: "Original",
      visibility: "private",
    });
    async function approveScopes(selected: string[]) {
      const { location, verifier } = await authorize(clientId, cookie, {
        scope: requested.join(" "),
        resource: mcpResource,
        prompt: "consent",
      });
      const answer = await post(
        "/oauth2/consent",
        { accept: true, oauth_query: location.search.slice(1), scope: selected.join(" ") },
        cookie,
      );
      expect(answer.status).toBe(200);
      const { url } = redirectResponse.parse(await answer.json());
      const code = new URL(url).searchParams.get("code");
      if (!code) throw new Error("Missing authorization code");
      const issued = await exchange(clientId, code, verifier, mcpResource);
      expect(issued.status).toBe(200);
      return tokenResponse.parse(await issued.json()).access_token;
    }
    const token = await approveScopes(requested);
    const [{ id }] = await listConsents(cookie);
    const client = await connectMcpClient(testApp.application, { token });
    const edit = () =>
      client.callTool({
        name: TOOL_REGISTRY.call_operation.name,
        arguments: {
          name: "workbooks.updateWorkbook",
          input: { id: workbook.id, name: "Updated", expectedRevision: "1" },
        },
      });
    const disconnect = () => post("/oauth2/delete-consent", { id }, cookie);
    return {
      clientId,
      workbook,
      client,
      edit,
      disconnect,
      approveScopes,
      requested,
      consents: () => listConsents(cookie),
    };
  }

  it.runIf(agentWritesEnabled)(
    "refuses the original JWT after a downgrade and a new write grant",
    async () => {
      const app = await writableApp();
      try {
        await app.approveScopes(scopes);
        await app.approveScopes(app.requested);
        expect((await app.edit()).isError).toBe(true);
        expect(
          await db.select().from(agentWrites).where(eq(agentWrites.clientId, app.clientId)),
        ).toHaveLength(0);
      } finally {
        await app.client.close();
      }
    },
  );

  it.runIf(agentWritesEnabled)("refuses a replay after disconnect", async () => {
    const app = await writableApp();
    const input = { name: "Draft", visibility: "private", idempotencyKey: randomUUID() };
    const create = () =>
      app.client.callTool({
        name: TOOL_REGISTRY.call_operation.name,
        arguments: { name: "workbooks.createWorkbook", input },
      });
    try {
      const first = await create();
      expect(first.isError).not.toBe(true);
      expect((await create()).structuredContent).toEqual(first.structuredContent);
      expect((await app.disconnect()).status).toBe(200);
      expect((await create()).isError).toBe(true);
      expect(
        await db.select().from(agentWrites).where(eq(agentWrites.clientId, app.clientId)),
      ).toHaveLength(1);
    } finally {
      await app.client.close();
    }
  });

  it.runIf(agentWritesEnabled)(
    "revokes a write paused between the first grant check and reservation",
    async () => {
      const app = await writableApp();
      const store = testApp.module.get(AgentChangeStore);
      const paused = holdRequest();
      const resume = holdRequest();
      const spy = vi.spyOn(store, "begin").mockImplementationOnce(async (input) => {
        paused.release();
        await resume.pending;
        return store.begin(input);
      });
      try {
        const editing = app.edit();
        await paused.pending;
        expect((await app.disconnect()).status).toBe(200);
        resume.release();
        expect((await editing).isError).toBe(true);
        expect(
          await db.select().from(agentWrites).where(eq(agentWrites.clientId, app.clientId)),
        ).toMatchObject([{ outcome: "failed" }]);
        expect(
          await db.select().from(workbooks).where(eq(workbooks.id, app.workbook.id)),
        ).toMatchObject([{ name: "Original" }]);
      } finally {
        resume.release();
        spy.mockRestore();
        await app.client.close();
      }
    },
  );

  it.runIf(agentWritesEnabled)(
    "makes revocation visible while waiting for an already dispatched write",
    async () => {
      const app = await writableApp();
      const dispatch = testApp.module.get(InternalOperationDispatch);
      const paused = holdRequest();
      const resume = holdRequest();
      const spy = vi.spyOn(dispatch, "write").mockImplementationOnce(async (...args) => {
        paused.release();
        await resume.pending;
        return dispatch.write(...args);
      });
      try {
        const editing = app.edit();
        await paused.pending;
        let returned = false;
        const removal = app.disconnect().finally(() => {
          returned = true;
        });
        await vi.waitFor(async () => expect(await app.consents()).toHaveLength(0));
        expect(returned).toBe(false);
        resume.release();
        expect((await editing).isError).not.toBe(true);
        expect((await removal).status).toBe(200);
        expect(
          await db.select().from(agentWrites).where(eq(agentWrites.clientId, app.clientId)),
        ).toMatchObject([{ outcome: "succeeded" }]);
        expect((await app.edit()).isError).toBe(true);
      } finally {
        resume.release();
        spy.mockRestore();
        await app.client.close();
      }
    },
  );

  it("lists an account's approvals beyond the first page and lets it disconnect an omitted app", async () => {
    const alice = await signIn();
    const bob = await signIn();
    const clients = await Promise.all(Array.from({ length: 102 }, () => seedClient()));
    const now = new Date();
    const approvals = await db
      .insert(oauthConsents)
      .values(
        clients.map(({ clientId }, index) => ({
          clientId,
          userId: index === 101 ? bob.userId : alice.userId,
          scopes,
          createdAt: now,
          updatedAt: now,
        })),
      )
      .returning();
    const owned = approvals
      .filter(({ userId }) => userId === alice.userId)
      .map(({ id }) => id)
      .sort();
    const first = await listConsents(alice.cookie);
    expect(first.map(({ id }) => id)).toEqual(owned.slice(0, 100));
    const after = first.at(-1)?.id;
    const rest = await request(`/oauth2/get-consents?after=${after}`, {
      headers: { cookie: alice.cookie },
    });
    expect(rest.status).toBe(200);
    const remaining = consentsResponse.parse(await rest.json());
    expect(remaining.map(({ id }) => id)).toEqual(owned.slice(100));
    expect(
      (await post("/oauth2/delete-consent", { id: remaining[0].id }, alice.cookie)).status,
    ).toBe(200);
    expect(await listConsents(alice.cookie)).toEqual(first);
    expect((await listConsents(bob.cookie)).map(({ id }) => id)).toEqual([approvals[101].id]);
    expect(
      (await request("/oauth2/get-consents?after=invalid", { headers: { cookie: alice.cookie } }))
        .status,
    ).toBe(400);
    expect((await request(`/oauth2/get-consents?after=${after}`)).status).toBe(401);
  });

  it("only identifies the app when the consent query and client ID match a signed request", async () => {
    const { cookie } = await signIn();
    const { clientId } = await seedClient();
    const { location } = await authorize(clientId, cookie);
    const original = location.search.slice(1);
    const lookup = (oauth_query: string, client_id = clientId) =>
      post("/oauth2/public-client-prelogin", { oauth_query, client_id }, cookie);

    const verified = await lookup(original);
    expect(verified.status).toBe(200);
    expect(await verified.json()).toMatchObject({
      client_id: clientId,
      client_name: "Research app",
    });

    const changed = new URLSearchParams(original);
    changed.set("redirect_uri", "https://different.example/callback");
    const invalid = await lookup(changed.toString());
    expect(invalid.status).toBe(400);
    expect(await invalid.json()).not.toHaveProperty("client_name");

    const wrongClient = await lookup(original, "different-client");
    expect(wrongClient.status).toBe(401);
    expect(await wrongClient.json()).not.toHaveProperty("client_name");
  });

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

  it("never lets a revocation request for one app's refresh token end another app's access", async () => {
    const { cookie } = await signIn();
    const appA = await seedClient();
    const appB = await seedClient();
    const first = await connect(appA.clientId, cookie);
    const other = await connect(appB.clientId, cookie);
    const rotated = await refresh(appA.clientId, first.refresh_token);
    expect(rotated.status).toBe(200);
    const current = tokenResponse.parse(await rotated.json());

    const revocation = await request("/oauth2/revoke", {
      method: "POST",
      body: new URLSearchParams({
        token: first.refresh_token,
        token_type_hint: "refresh_token",
        client_id: appB.clientId,
      }),
    });
    expect(revocation.status).toBe(400);

    expect((await refresh(appB.clientId, other.refresh_token)).status).toBe(200);
    expect((await refresh(appA.clientId, current.refresh_token)).status).toBe(200);
  });

  it.each([
    ["online", "openid openjii:read"],
    ["offline", "openid offline_access openjii:read"],
  ])(
    "revokes an outstanding %s authorization code when its owner disconnects",
    async (_kind, scope) => {
      const alice = await signIn();
      const bob = await signIn();
      const { clientId } = await seedClient({ clientId: String.raw`research%_\app` });
      await db.insert(oauthClientResources).values({ clientId, resourceId: mcpResource });
      const options = { resource: mcpResource, scope };
      const aliceRequest = await authorize(clientId, alice.cookie, options);
      const bobRequest = await authorize(clientId, bob.cookie, options);
      const aliceCode = await approve(aliceRequest.location, alice.cookie);
      const bobCode = await approve(bobRequest.location, bob.cookie);
      const [consent] = await listConsents(alice.cookie);
      const otherVerifications = ["x".repeat(43), "auth-state:example"];
      const value = JSON.stringify({
        type: "authorization_code",
        userId: alice.userId,
        query: { client_id: clientId },
      });
      await db.insert(verifications).values(
        otherVerifications.map((identifier) => ({
          identifier,
          value,
          expiresAt: new Date(Date.now() + 60_000),
        })),
      );

      expect((await post("/oauth2/delete-consent", { id: consent.id }, alice.cookie)).status).toBe(
        200,
      );
      const pending = await db
        .select({ identifier: verifications.identifier })
        .from(verifications)
        .where(
          inArray(verifications.identifier, [
            hash(aliceCode),
            hash(bobCode),
            ...otherVerifications,
          ]),
        );
      expect(pending.map(({ identifier }) => identifier).sort()).toEqual(
        [hash(bobCode), ...otherVerifications].sort(),
      );
      const result = await exchange(clientId, aliceCode, aliceRequest.verifier, mcpResource);
      expect(result.status).toBe(400);
      const error = z
        .object({ error: z.literal("invalid_grant") })
        .passthrough()
        .parse(await result.json());
      expect(error).not.toHaveProperty("access_token");
      expect(error).not.toHaveProperty("refresh_token");
      expect((await exchange(clientId, bobCode, bobRequest.verifier, mcpResource)).status).toBe(
        200,
      );
    },
  );

  it("requires a researcher session to authorize and manage apps", async () => {
    const { cookie, userId } = await signIn();
    const { clientId } = await seedClient();
    const { location } = await authorize(clientId, cookie);
    await approve(location, cookie);
    const [consent] = await listConsents(cookie);
    const created = await post("/api-key/create", { name: "Research key" }, cookie);
    expect(created.status).toBe(200);
    const { key } = z.object({ key: z.string() }).parse(await created.json());
    const keyHeaders = { "x-api-key": key };
    const session = await request("/get-session", { headers: keyHeaders });
    expect(session.status).toBe(200);
    expect(
      z.object({ user: z.object({ id: z.string() }) }).parse(await session.json()).user.id,
    ).toBe(userId);

    const { query } = authorizationParameters(clientId, { scope: null });
    for (const method of ["GET", "POST"] as const) {
      const response = await requestAuthorization(query, method, {
        ...keyHeaders,
        origin: webOrigin,
        accept: "text/html",
        "sec-fetch-mode": "navigate",
      });
      expect(response.status, method).toBe(302);
      const redirect = new URL(response.headers.get("location") ?? "");
      expect(redirect.pathname).toBe("/login");
      expect(redirect.searchParams.has("code")).toBe(false);
      expect(redirect.searchParams.get("scope")).toBe(scopes.join(" "));
    }

    const oauth_query = location.search.slice(1);
    for (const [path, body, status] of [
      ["/oauth2/consent", { accept: true, oauth_query }, 401],
      ["/oauth2/continue", { selected: true, oauth_query }, 401],
      ["/oauth2/delete-consent", { id: consent.id }, 401],
      ["/oauth2/update-consent", { id: consent.id, update: { scopes } }, 404],
    ] as const) {
      const result = await request(path, {
        method: "POST",
        headers: { ...keyHeaders, origin: webOrigin, "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      expect(result.status, path).toBe(status);
    }
    expect((await request("/oauth2/get-consents", { headers: keyHeaders })).status).toBe(401);
    expect(await listConsents(cookie)).toEqual([consent]);
  });

  it.each([
    { kind: "empty", scope: "" },
    { kind: "whitespace", scope: " \t " },
  ])("uses the default scopes for an $kind scope", async ({ scope }) => {
    const { clientId } = await seedClient({ scopes: [...scopes, "profile"] });
    const { query } = authorizationParameters(clientId, { scope });
    for (const method of ["GET", "POST"] as const) {
      const response = await requestAuthorization(query, method, {
        origin: webOrigin,
        accept: "text/html",
        "sec-fetch-mode": "navigate",
      });
      expect(response.status, method).toBe(302);
      const redirect = new URL(response.headers.get("location") ?? "");
      expect(redirect.searchParams.get("scope"), method).toBe(scopes.join(" "));
    }
  });

  it("signs ID tokens and resource access tokens with the RS256 keys it publishes", async () => {
    const { cookie } = await signIn();
    const { clientId } = await seedClient();
    await db.insert(oauthClientResources).values({ clientId, resourceId: mcpResource });
    const { location, verifier } = await authorize(clientId, cookie, { resource: mcpResource });
    const code = await approve(location, cookie);
    const result = await exchange(clientId, code, verifier, mcpResource);
    expect(result.status).toBe(200);
    const tokens = tokenResponse.extend({ id_token: z.string() }).parse(await result.json());
    const published = await request("/jwks");
    expect(published.status).toBe(200);
    const { keys } = signingKeys.parse(await published.json());

    for (const [issued, audience] of [
      [tokens.access_token, mcpResource],
      [tokens.id_token, clientId],
    ]) {
      const { alg, kid } = tokenHeader.parse(tokenPart(issued, 0));
      expect(alg).toBe("RS256");
      const key = keys.find((candidate) => candidate.kid === kid);
      if (!key) throw new Error(`No published key ${kid}`);
      const [header, payload, signature] = issued.split(".");
      expect(
        verify(
          "sha256",
          Buffer.from(`${header}.${payload}`),
          createPublicKey({ format: "jwk", key }),
          Buffer.from(signature, "base64url"),
        ),
      ).toBe(true);
      const claims = tokenClaims.parse(tokenPart(issued, 1));
      expect(claims.iss).toBe(mcpIssuer);
      expect([claims.aud].flat()).toContain(audience);
      expect(claims.exp).toBeGreaterThan(Math.floor(Date.now() / 1_000));
    }
    const accessClaims = tokenClaims.parse(tokenPart(tokens.access_token, 1));
    expect(accessClaims.exp - accessClaims.iat).toBe(900);
  });

  it("keeps metadata clients read-only by default and requires fresh consent for writes", async () => {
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
      });

    const initial = await authorize(clientId, cookie, {
      resource: mcpResource,
      scope: null,
    });
    expect(initial.location.searchParams.get("scope")).toBe(scopes.join(" "));
    const code = await approve(initial.location, cookie);
    const tokenResult = await exchange(clientId, code, initial.verifier, mcpResource);
    expect(tokenResult.status).toBe(200);
    const tokens = tokenResponse.parse(await tokenResult.json());
    expect(tokens.access_token.split(".")).toHaveLength(3);
    expect(tokens.scope).toBe(scopes.join(" "));
    expect(accessTokenScope(tokens.access_token)).toBe(scopes.join(" "));

    const { query } = authorizationParameters(clientId, {
      resource: mcpResource,
      scope: [...scopes, "openjii:write"].join(" "),
    });
    const writing = await requestAuthorization(query, "GET", {
      cookie,
      origin: webOrigin,
      accept: "text/html",
      "sec-fetch-mode": "navigate",
    });
    if (agentWritesEnabled) {
      expect(writing.status).toBe(302);
      const prompt = new URL(writing.headers.get("location") ?? "");
      expect(prompt.pathname).toBe("/oauth/consent");
      expect(prompt.searchParams.get("scope")?.split(" ")).toContain(MCP_SCOPES.write);
      expect(prompt.searchParams.has("code")).toBe(false);
    } else {
      expect(writing.status).toBe(302);
      const target = new URL(writing.headers.get("location") ?? "");
      expect(target.origin).toBe(new URL(redirectUri).origin);
      expect(target.searchParams.has("code")).toBe(true);
    }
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
    const [consent] = await db
      .select()
      .from(oauthConsents)
      .where(eq(oauthConsents.clientId, clientId));
    expect(consent.scopes).toEqual(scopes);
  });

  it("removes a closed account's app approvals, stored tokens and unused codes", async () => {
    const alice = await signIn();
    const bob = await signIn();
    const { clientId } = await seedClient();
    const tokens = await connect(clientId, alice.cookie);
    const bobTokens = await connect(clientId, bob.cookie);
    const pending = await authorize(clientId, alice.cookie);
    const unusedCode = pending.location.searchParams.get("code");
    if (!unusedCode) throw new Error("An approved app should receive a code");

    const closed = await testApp.module.get(DeleteUserUseCase).execute(alice.userId);
    expect(closed.isSuccess()).toBe(true);

    const refused = await refresh(clientId, tokens.refresh_token);
    expect(refused.status).toBe(400);
    expect(await refused.json()).toMatchObject({ error: "invalid_grant" });
    const unused = await exchange(clientId, unusedCode, pending.verifier);
    expect(unused.status).toBe(400);
    expect(await unused.json()).toMatchObject({ error: "invalid_grant" });
    expect(
      await db.select().from(oauthConsents).where(eq(oauthConsents.userId, alice.userId)),
    ).toEqual([]);
    expect(
      await db.select().from(oauthRefreshTokens).where(eq(oauthRefreshTokens.userId, alice.userId)),
    ).toEqual([]);
    expect(
      await db.select().from(oauthAccessTokens).where(eq(oauthAccessTokens.userId, alice.userId)),
    ).toEqual([]);
    expect(
      await db
        .select()
        .from(verifications)
        .where(eq(verifications.identifier, hash(unusedCode))),
    ).toEqual([]);
    expect((await listConsents(bob.cookie)).map((entry) => entry.clientId)).toEqual([clientId]);
    expect((await refresh(clientId, bobTokens.refresh_token)).status).toBe(200);
  });

  it("leaves a repeated scope to the provider", async () => {
    const { clientId } = await seedClient();
    const { query } = authorizationParameters(clientId, { scope: "openid" });
    query.append("scope", MCP_SCOPES.read);
    const headers = { origin: webOrigin, accept: "text/html", "sec-fetch-mode": "navigate" };

    const refused = await requestAuthorization(query, "GET", headers);
    expect(refused.status).toBe(302);
    const location = new URL(refused.headers.get("location") ?? "");
    expect(`${location.origin}${location.pathname}`).toBe(redirectUri);
    expect(location.searchParams.get("error")).toBe("invalid_request");

    const form = await requestAuthorization(query, "POST", headers);
    expect(form.status).toBe(302);
    const signInPage = new URL(form.headers.get("location") ?? "");
    expect(signInPage.pathname).toBe("/login");
    expect(signInPage.searchParams.get("scope")).not.toBe(scopes.join(" "));
  });

  it("refuses a signed-in researcher who registers a resource through the server API", async () => {
    const { cookie } = await signIn();
    const identifier = "https://api.example.org/data";

    await expect(
      auth.api.adminCreateOAuthResource({ headers: new Headers({ cookie }), body: { identifier } }),
    ).rejects.toMatchObject({ status: "UNAUTHORIZED" });
    expect(
      await db.select().from(oauthResources).where(eq(oauthResources.identifier, identifier)),
    ).toEqual([]);
  });

  it("limits client and consent management to supported operations", async () => {
    const { cookie, userId } = await signIn();
    const client = await seedClient({
      userId,
      tokenEndpointAuthMethod: "client_secret_post",
      clientSecret: hash("test-client-secret"),
    });
    const authorization = await authorize(client.clientId, cookie);
    await approve(authorization.location, cookie);
    const [consent] = await listConsents(cookie);
    const clientReference = { client_id: client.clientId };
    const registration = { redirect_uris: [redirectUri], token_endpoint_auth_method: "none" };
    const update = { ...clientReference, update: { client_name: "Changed app" } };
    const refused = [
      ["/oauth2/register", "POST", registration, 403],
      ["/oauth2/create-client", "POST", registration, 401],
      ["/oauth2/update-client", "POST", update, 401],
      ["/oauth2/delete-client", "POST", clientReference, 401],
      ["/oauth2/update-consent", "POST", { id: consent.id, update: { scopes } }, 404],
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

describe("app connection notices", () => {
  const appName = "Research Notebook";
  const signInScopes = ["openid", "offline_access"];
  const hooks: NonNullable<BetterAuthOptions["hooks"]> = auth.options.hooks;
  const originalHooks = { ...hooks };
  const hookDatabase = createSecondaryDatabase();
  let hookApp: Awaited<ReturnType<typeof registerAppHook>> | undefined;

  async function registerAppHook() {
    const module = await Test.createTestingModule({
      imports: [BetterAuthModule.forRoot({ auth, disableGlobalAuthGuard: true })],
      providers: [
        AppConnectionAuthHook,
        AppConnectionRepository,
        NotifyAppConnectionUseCase,
        { provide: "DATABASE", useValue: hookDatabase.database },
        {
          provide: NotificationDispatchService,
          useValue: testApp.module.get<NotificationDispatchService>(NotificationDispatchService),
        },
      ],
    }).compile();
    return module.createNestApplication().init();
  }

  beforeAll(async () => {
    hookApp = await registerAppHook();
  });

  afterAll(async () => {
    hooks.before = originalHooks.before;
    hooks.after = originalHooks.after;
    try {
      await hookApp?.close();
    } finally {
      await hookDatabase.close();
    }
  });

  const appNotices = () =>
    db
      .select({
        recipientId: notifications.recipientId,
        type: notifications.type,
        params: notifications.params,
      })
      .from(notifications)
      .where(inArray(notifications.type, ["app_connected", "app_disconnected"]));

  const remove = (id: string, cookie: string) => post("/oauth2/delete-consent", { id }, cookie);

  async function expectQueuedEmails(recipientId: string, ...types: string[]) {
    const deliveries = await queuedDeliveriesFor(db, recipientId);
    expect(deliveries.toSorted((a, b) => a.type.localeCompare(b.type))).toMatchObject(
      types.toSorted().map((type) => ({ type, channel: "email", status: "pending" })),
    );
    return deliveries;
  }

  it("emails only the researcher who connects an app and stays quiet on repeat approval", async () => {
    const owner = await signInResearcher();
    const other = await signInResearcher();
    const app = await seedClient({ name: appName });
    await db.insert(notificationPreferences).values({
      userId: owner.userId,
      category: "account_security",
      channel: "email",
      enabled: false,
    });

    await approve((await authorize(app.clientId, owner.cookie)).location, owner.cookie);
    const notices = await appNotices();
    expect(notices).toHaveLength(1);
    const [notice] = notices;
    const connectedAt = z.iso.datetime().parse(notice.params.connectedAt);
    expect(notice).toEqual({
      recipientId: owner.userId,
      type: "app_connected",
      params: { appName, readAccess: "true", connectedAt, grantedScopes: scopes.join(" ") },
    });
    const deliveries = await expectQueuedEmails(owner.userId, "app_connected");
    await expectQueuedEmails(other.userId);

    const worker = testApp.module.get(NotificationOutboxWorker);
    expect(await worker.drain()).toMatchObject({ sent: 1 });
    expect(received).toHaveLength(1);
    expect(received[0].to).toBe(owner.email);
    const sent = [{ ...deliveries[0], status: "sent" }];

    const { location } = await authorize(app.clientId, owner.cookie);
    expect(location.searchParams.get("code")).toBeTruthy();
    expect(await queuedDeliveriesFor(db, owner.userId)).toEqual(sent);

    const repeat = await authorize(app.clientId, owner.cookie, { prompt: "consent" });
    await approve(repeat.location, owner.cookie);
    expect(await appNotices()).toEqual([notice]);
    expect(await queuedDeliveriesFor(db, owner.userId)).toEqual(sent);
    await expectQueuedEmails(other.userId);
    expect(await worker.drain()).toMatchObject({ sent: 0 });
    expect(received).toHaveLength(1);
  });

  it("notifies on the first openid-only approval and stays quiet on an unchanged repeat", async () => {
    const owner = await signInResearcher();
    const app = await seedClient({ name: appName, scopes: ["openid"] });
    const first = await authorize(app.clientId, owner.cookie, { scope: "openid" });
    await approve(first.location, owner.cookie);

    const notices = await appNotices();
    expect(notices).toHaveLength(1);
    const [notice] = notices;
    const connectedAt = z.iso.datetime().parse(notice.params.connectedAt);
    expect(notice).toEqual({
      recipientId: owner.userId,
      type: "app_connected",
      params: { appName, connectedAt, grantedScopes: "openid" },
    });
    const deliveries = await expectQueuedEmails(owner.userId, "app_connected");

    const repeat = await authorize(app.clientId, owner.cookie, {
      scope: "openid",
      prompt: "consent",
    });
    await approve(repeat.location, owner.cookie);
    expect(await appNotices()).toEqual(notices);
    expect(await queuedDeliveriesFor(db, owner.userId)).toEqual(deliveries);

    const worker = testApp.module.get(NotificationOutboxWorker);
    expect(await worker.drain()).toMatchObject({ sent: 1 });
    expect(received).toHaveLength(1);
    expect(received[0].to).toBe(owner.email);
  });

  it("sends one notice and email for overlapping first approvals", async () => {
    const owner = await signInResearcher();
    const app = await seedClient({ name: appName });
    const { location } = await authorize(app.clientId, owner.cookie);

    await Promise.all([approve(location, owner.cookie), approve(location, owner.cookie)]);

    expect(await appNotices()).toMatchObject([
      { recipientId: owner.userId, type: "app_connected" },
    ]);
    await expectQueuedEmails(owner.userId, "app_connected");
  });

  it.each(["profile", "offline_access"])(
    "notifies when the researcher later grants %s",
    async (addedScope) => {
      const owner = await signInResearcher();
      const grantedScopes = `openid ${addedScope}`;
      const app = await seedClient({ name: appName, scopes: grantedScopes.split(" ") });
      const approveWith = async (scope: string) => {
        const { location } = await authorize(app.clientId, owner.cookie, {
          scope,
          prompt: "consent",
        });
        await approve(location, owner.cookie);
      };

      await approveWith("openid");
      const initial = await appNotices();
      expect(initial).toMatchObject([
        { recipientId: owner.userId, type: "app_connected", params: { grantedScopes: "openid" } },
      ]);
      const worker = testApp.module.get(NotificationOutboxWorker);
      expect(await worker.drain()).toMatchObject({ sent: 1 });

      await approveWith(grantedScopes);
      const notices = await appNotices();
      expect(notices).toHaveLength(2);
      expect(notices).toContainEqual(initial[0]);
      expect(notices.find(({ params }) => params.addedScopes === addedScope)).toMatchObject({
        recipientId: owner.userId,
        type: "app_connected",
        params: { grantedScopes },
      });
      expect(await worker.drain()).toMatchObject({ sent: 1 });
      expect(received).toHaveLength(2);
      expect(received[1].to).toBe(owner.email);
    },
  );

  it("notifies once when overlapping approvals save the same permission upgrade", async () => {
    const owner = await signInResearcher();
    const approvedScopes = scopes;
    const app = await seedClient({ name: appName, scopes: approvedScopes });
    await approve(
      (await authorize(app.clientId, owner.cookie, { scope: signInScopes.join(" ") })).location,
      owner.cookie,
    );
    const priorNotices = await appNotices();

    const requestUpgrade = () =>
      authorize(app.clientId, owner.cookie, { scope: approvedScopes.join(" ") });
    const [first, second] = await Promise.all([requestUpgrade(), requestUpgrade()]);
    const [{ id }] = await listConsents(owner.cookie);
    const savedApproval = () =>
      db
        .select({ updatedAt: oauthConsents.updatedAt })
        .from(oauthConsents)
        .where(eq(oauthConsents.id, id));
    const before = hooks.before;
    const gates = [holdRequest(), holdRequest()];
    let arrived = 0;
    hooks.before = createAuthMiddleware(async (ctx) => {
      await before?.(ctx);
      if (ctx.path === "/oauth2/consent") {
        await gates.at(arrived++)?.pending;
      }
    });
    const updates = [approve(first.location, owner.cookie), approve(second.location, owner.cookie)];
    const settled = Promise.allSettled(updates);
    let firstSavedAt: Date;
    try {
      await expect.poll(() => arrived).toBe(2);
      gates[0].release();
      await Promise.race(updates);
      [{ updatedAt: firstSavedAt }] = await savedApproval();
      // Approval timestamps have one-second resolution.
      await expect
        .poll(Date.now, { timeout: 2_000 })
        .toBeGreaterThanOrEqual(firstSavedAt.getTime() + 1_000);
      gates[1].release();
      await Promise.all(updates);
      const [{ updatedAt: secondSavedAt }] = await savedApproval();
      expect(secondSavedAt.getTime()).toBeGreaterThan(firstSavedAt.getTime());
    } finally {
      for (const gate of gates) gate.release();
      await settled;
      hooks.before = before;
    }

    const notices = await appNotices();
    expect(notices).toHaveLength(2);
    expect(notices).toContainEqual(priorNotices[0]);
    expect(notices).toContainEqual({
      recipientId: owner.userId,
      type: "app_connected",
      params: {
        appName,
        readAccess: "true",
        connectedAt: firstSavedAt.toISOString(),
        grantedScopes: approvedScopes.join(" "),
        addedScopes: MCP_SCOPES.read,
      },
    });
    await expectQueuedEmails(owner.userId, "app_connected", "app_connected");
  });

  it("notifies for each overlapping approval that grants a permission again", async () => {
    const owner = await signInResearcher();
    const approvedScopes = scopes;
    const app = await seedClient({ name: appName, scopes: approvedScopes });
    const requestApproval = (requestedScopes: string[]) =>
      authorize(app.clientId, owner.cookie, {
        scope: requestedScopes.join(" "),
        prompt: "consent",
      });
    await approve((await requestApproval(signInScopes)).location, owner.cookie);
    const [{ id }] = await listConsents(owner.cookie);
    const savedApproval = async () => {
      const [saved] = await db
        .select({ scopes: oauthConsents.scopes, updatedAt: oauthConsents.updatedAt })
        .from(oauthConsents)
        .where(eq(oauthConsents.id, id));
      return saved;
    };

    const [first, second] = await Promise.all([
      requestApproval(approvedScopes),
      requestApproval(approvedScopes),
    ]);
    const before = hooks.before;
    let arrived = false;
    const gate = holdRequest();
    hooks.before = createAuthMiddleware(async (ctx) => {
      await before?.(ctx);
      if (ctx.path === "/oauth2/consent" && !arrived) {
        arrived = true;
        await gate.pending;
      }
    });
    const secondUpgrade = approve(second.location, owner.cookie);
    const settled = Promise.allSettled([secondUpgrade]);
    try {
      await expect.poll(() => arrived).toBe(true);
      await approve(first.location, owner.cookie);
      const firstSaved = await savedApproval();
      expect(firstSaved.scopes).toEqual(approvedScopes);

      await approve((await requestApproval(signInScopes)).location, owner.cookie);
      expect((await savedApproval()).scopes).toEqual(signInScopes);
      await expectQueuedEmails(owner.userId, "app_connected", "app_connected");

      await expect
        .poll(Date.now, { timeout: 2_000 })
        .toBeGreaterThanOrEqual(firstSaved.updatedAt.getTime() + 1_000);
      gate.release();
      await secondUpgrade;
      const secondSaved = await savedApproval();
      expect(secondSaved.scopes).toEqual(approvedScopes);
      expect(secondSaved.updatedAt.getTime()).toBeGreaterThan(firstSaved.updatedAt.getTime());
    } finally {
      gate.release();
      await settled;
      hooks.before = before;
    }

    const notices = await appNotices();
    const deliveries = await queuedDeliveriesFor(db, owner.userId);
    expect({ notices: notices.length, emails: deliveries.length }).toEqual({
      notices: 3,
      emails: 3,
    });
    expect(notices.filter(({ params }) => params.readAccess === "true")).toHaveLength(2);
    await expectQueuedEmails(owner.userId, "app_connected", "app_connected", "app_connected");
  });

  it("uses the committed upgrade when its notice runs after a later approval", async () => {
    const owner = await signInResearcher();
    const approvedScopes = scopes;
    const app = await seedClient({ name: appName, scopes: approvedScopes });
    await approve(
      (await authorize(app.clientId, owner.cookie, { scope: signInScopes.join(" ") })).location,
      owner.cookie,
    );
    const [{ id }] = await listConsents(owner.cookie);
    const { location } = await authorize(app.clientId, owner.cookie, {
      scope: approvedScopes.join(" "),
    });

    const after = hooks.after;
    const gate = holdRequest();
    let arrived = false;
    hooks.after = createAuthMiddleware(async (ctx) => {
      if (ctx.path === "/oauth2/consent" && !arrived) {
        arrived = true;
        await gate.pending;
      }
      await after?.(ctx);
    });
    const upgrade = approve(location, owner.cookie);
    const settled = Promise.allSettled([upgrade]);
    let connectedAt: string;
    try {
      await expect.poll(() => arrived).toBe(true);
      const [saved] = await db.select().from(oauthConsents).where(eq(oauthConsents.id, id));
      expect(saved.scopes).toEqual(approvedScopes);
      connectedAt = saved.updatedAt.toISOString();

      await expect
        .poll(Date.now, { timeout: 2_000 })
        .toBeGreaterThanOrEqual(saved.updatedAt.getTime() + 1_000);
      const downgrade = await authorize(app.clientId, owner.cookie, {
        prompt: "consent",
        scope: signInScopes.join(" "),
      });
      await approve(downgrade.location, owner.cookie);
      const [latest] = await db.select().from(oauthConsents).where(eq(oauthConsents.id, id));
      expect(latest.scopes).toEqual(signInScopes);
      expect(latest.updatedAt.getTime()).toBeGreaterThan(saved.updatedAt.getTime());
      await expectQueuedEmails(owner.userId, "app_connected");
      gate.release();
      await upgrade;
    } finally {
      gate.release();
      await settled;
      hooks.after = after;
    }

    const notices = await appNotices();
    expect(notices).toHaveLength(2);
    expect(notices).toContainEqual({
      recipientId: owner.userId,
      type: "app_connected",
      params: {
        appName,
        readAccess: "true",
        connectedAt,
        grantedScopes: scopes.join(" "),
        addedScopes: MCP_SCOPES.read,
      },
    });
    await expectQueuedEmails(owner.userId, "app_connected", "app_connected");
  });

  it.each([
    ["letter with a combining mark", "e\u0301"],
    ["joined emoji", "👩‍🔬"],
  ])("keeps a %s whole at the end of a shortened app name", async (_label, finalGrapheme) => {
    const owner = await signInResearcher();
    const first200 = `${"a".repeat(199)}${finalGrapheme}`;
    const app = await seedClient({ name: `${first200}x` });

    await approve((await authorize(app.clientId, owner.cookie)).location, owner.cookie);
    const [{ id }] = await listConsents(owner.cookie);
    expect((await remove(id, owner.cookie)).status).toBe(200);

    const expected = `${first200}…`;
    const notices = await appNotices();
    expect(notices.map(({ type }) => type).sort()).toEqual(["app_connected", "app_disconnected"]);
    expect(notices.map(({ params }) => params.appName)).toEqual([expected, expected]);
    await expectQueuedEmails(owner.userId, "app_connected", "app_disconnected");
  });

  it("notifies on a stored approval even when the app receives no code", async () => {
    const owner = await signInResearcher();
    const app = await seedClient({ name: appName });
    const { location } = await authorize(app.clientId, owner.cookie);
    await db
      .update(oauthClients)
      .set({ disabled: true })
      .where(eq(oauthClients.clientId, app.clientId));
    const answer = await post(
      "/oauth2/consent",
      { accept: true, oauth_query: location.search.slice(1) },
      owner.cookie,
    );
    const redirect = z.object({ url: z.string() }).parse(await answer.json());
    const returned = new URL(redirect.url, webOrigin);
    expect(returned.searchParams.has("code")).toBe(false);
    expect(returned.searchParams.has("error")).toBe(true);

    expect((await listConsents(owner.cookie)).map(({ clientId }) => clientId)).toEqual([
      app.clientId,
    ]);
    const notices = await appNotices();
    expect(notices).toHaveLength(1);
    expect(notices[0]).toMatchObject({
      recipientId: owner.userId,
      type: "app_connected",
      params: { appName, readAccess: "true" },
    });
    await expectQueuedEmails(owner.userId, "app_connected");
  });

  it("notifies again when a previously removed permission is granted", async () => {
    const owner = await signInResearcher();
    const approvedScopes = scopes;
    const app = await seedClient({ scopes: approvedScopes });
    const approveWith = async (requestedScopes: string[]) => {
      const { location } = await authorize(app.clientId, owner.cookie, {
        scope: requestedScopes.join(" "),
        prompt: "consent",
      });
      await approve(location, owner.cookie);
    };

    const firstApprovalTime = Date.now();
    vi.setSystemTime(firstApprovalTime);
    try {
      await approveWith(signInScopes);
      await approveWith(approvedScopes);
      await approveWith(signInScopes);
      const [{ id }] = await listConsents(owner.cookie);
      const [saved] = await db
        .select({ scopes: oauthConsents.scopes })
        .from(oauthConsents)
        .where(eq(oauthConsents.id, id));
      expect(saved.scopes).toEqual(signInScopes);
      expect(await appNotices()).toHaveLength(2);

      vi.setSystemTime(firstApprovalTime + 1_000);
      await approveWith(approvedScopes);
    } finally {
      vi.useRealTimers();
    }
    const notices = await appNotices();
    expect(notices).toHaveLength(3);
    expect(notices.filter(({ params }) => params.readAccess === "true")).toHaveLength(2);
    await expectQueuedEmails(owner.userId, "app_connected", "app_connected", "app_connected");
  });

  it("notifies again when the researcher reconnects the app", async () => {
    const owner = await signInResearcher();
    const app = await seedClient();
    const connectApp = async () => {
      await approve((await authorize(app.clientId, owner.cookie)).location, owner.cookie);
      const [{ id }] = await listConsents(owner.cookie);
      return id;
    };

    const first = await connectApp();
    expect((await remove(first, owner.cookie)).status).toBe(200);
    expect(await connectApp()).not.toBe(first);
    expect((await appNotices()).filter(({ type }) => type === "app_connected")).toHaveLength(2);
    await expectQueuedEmails(owner.userId, "app_connected", "app_connected", "app_disconnected");
  });

  it("stays quiet when a researcher declines or a request is refused", async () => {
    const owner = await signInResearcher();
    const app = await seedClient();
    const { location } = await authorize(app.clientId, owner.cookie);
    const oauth_query = location.search.slice(1);

    const declined = await post("/oauth2/consent", { accept: false, oauth_query }, owner.cookie);
    expect(declined.status).toBe(200);
    const { url } = redirectResponse.parse(await declined.json());
    expect(new URL(url).searchParams.get("error")).toBe("access_denied");
    expect((await post("/oauth2/consent", { accept: true, oauth_query })).status).toBe(401);
    const refused = await post(
      "/oauth2/consent",
      { accept: true, oauth_query, scope: "profile" },
      owner.cookie,
    );
    expect(refused.status).toBe(400);

    expect(await listConsents(owner.cookie)).toEqual([]);
    expect(await appNotices()).toEqual([]);
    await expectQueuedEmails(owner.userId);
  });

  it.each([appName, null])("notifies only the owner once when disconnecting %s", async (name) => {
    const owner = await signInResearcher();
    const other = await signInResearcher();
    const app = await seedClient({ name });
    await approve((await authorize(app.clientId, owner.cookie)).location, owner.cookie);
    const [{ id }] = await listConsents(owner.cookie);

    expect((await remove(id, other.cookie)).status).toBe(401);
    expect(await listConsents(owner.cookie)).toEqual([{ id, clientId: app.clientId }]);
    expect(await appNotices()).toHaveLength(1);
    await expectQueuedEmails(owner.userId, "app_connected");
    await expectQueuedEmails(other.userId);

    expect((await remove(id, owner.cookie)).status).toBe(200);
    expect((await remove(id, owner.cookie)).status).toBe(404);

    expect(await listConsents(owner.cookie)).toEqual([]);
    expect((await appNotices()).filter((notice) => notice.type === "app_disconnected")).toEqual([
      {
        recipientId: owner.userId,
        type: "app_disconnected",
        params: name ? { appName: name } : {},
      },
    ]);
    await expectQueuedEmails(owner.userId, "app_connected", "app_disconnected");
    await expectQueuedEmails(other.userId);
  });

  it.each([
    ["uppercase", (id: string) => id.toUpperCase()],
    ["without hyphens", (id: string) => id.replaceAll("-", "")],
  ])("notifies once after removing an approval using its ID %s", async (_format, spell) => {
    const owner = await signInResearcher();
    const app = await seedClient({ name: appName });
    await approve((await authorize(app.clientId, owner.cookie)).location, owner.cookie);
    const [{ id }] = await listConsents(owner.cookie);

    expect((await remove(spell(id), owner.cookie)).status).toBe(200);
    expect(await listConsents(owner.cookie)).toEqual([]);
    expect((await appNotices()).filter(({ type }) => type === "app_disconnected")).toHaveLength(1);
    await expectQueuedEmails(owner.userId, "app_connected", "app_disconnected");
  });

  it("leaves the approval and notices in place when the removal ID cannot be read", async () => {
    const owner = await signInResearcher();
    const app = await seedClient();
    await approve((await authorize(app.clientId, owner.cookie)).location, owner.cookie);
    const approvals = await listConsents(owner.cookie);
    const notices = await appNotices();

    const response = await remove("invalid-id", owner.cookie);
    expect(response.ok).toBe(false);
    expect(await listConsents(owner.cookie)).toEqual(approvals);
    expect(await appNotices()).toEqual(notices);
    await expectQueuedEmails(owner.userId, "app_connected");
  });

  it("sends an unnamed app notice when the name lookup fails", async () => {
    const owner = await signInResearcher();
    const app = await seedClient();
    const { location } = await authorize(app.clientId, owner.cookie);
    await hookDatabase.database.execute(sql`set search_path to pg_catalog`);
    try {
      await approve(location, owner.cookie);
    } finally {
      await hookDatabase.database.execute(sql`reset search_path`);
    }

    expect((await listConsents(owner.cookie)).map(({ clientId }) => clientId)).toEqual([
      app.clientId,
    ]);
    const [notice] = await appNotices();
    expect(notice).toMatchObject({ type: "app_connected", recipientId: owner.userId });
    expect(notice.params).not.toHaveProperty("appName");
    await expectQueuedEmails(owner.userId, "app_connected");
  });

  it("keeps the approval and removal when dispatch throws", async () => {
    const owner = await signInResearcher();
    const app = await seedClient();
    if (!hookApp) throw new Error("App connection hooks were not registered");
    vi.spyOn(hookApp.get(NotifyAppConnectionUseCase), "execute").mockRejectedValue(
      new Error("Notification dispatch unavailable"),
    );

    await approve((await authorize(app.clientId, owner.cookie)).location, owner.cookie);
    const [{ id, clientId }] = await listConsents(owner.cookie);
    expect(clientId).toBe(app.clientId);
    expect(await appNotices()).toEqual([]);

    expect((await remove(id, owner.cookie)).status).toBe(200);
    expect(await listConsents(owner.cookie)).toEqual([]);
    expect(await appNotices()).toEqual([]);
  });

  it("keeps the approval and the removal even when notification storage fails", async () => {
    const owner = await signInResearcher();
    const app = await seedClient();
    await db.execute(sql`
      alter table notifications add constraint test_app_notice_failure
      check (type not in ('app_connected', 'app_disconnected'))
    `);

    const errors = vi.spyOn(Logger.prototype, "error");
    try {
      await approve((await authorize(app.clientId, owner.cookie)).location, owner.cookie);
      const [{ id }] = await listConsents(owner.cookie);
      expect(id).toBeTruthy();

      expect((await remove(id, owner.cookie)).status).toBe(200);
      expect(await listConsents(owner.cookie)).toEqual([]);
      expect(await appNotices()).toEqual([]);
      await expectQueuedEmails(owner.userId);
      for (const type of ["app_connected", "app_disconnected"]) {
        expect(errors).toHaveBeenCalledWith({
          msg: "Failed to notify the owner about an app connection change",
          operation: "notify-app-connection",
          type,
          consentId: id,
          userId: owner.userId,
        });
      }
    } finally {
      errors.mockRestore();
      await db.execute(sql`alter table notifications drop constraint test_app_notice_failure`);
    }
  });
});

describe("OAuth token requests over HTTP", () => {
  let server: Server;
  let port: number;
  const tokenPath = `${auth.options.basePath}/oauth2/token`;
  const tokenUrl = new URL(tokenPath, auth.options.baseURL);
  const authorizePath = `${auth.options.basePath}/oauth2/authorize`;
  const bearerTokens = tokenResponse.extend({ token_type: z.string() });

  beforeAll(async () => {
    const handle = toNodeHandler(auth);
    server = createServer((incoming, outgoing) => {
      void handle(incoming, outgoing);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("The token server has no port");
    port = address.port;
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  });

  const dpopProof = () => createDpopProofSigner()(tokenUrl);

  function overHttp(method: string, path: string, headers: Record<string, string>, body?: string) {
    const sent =
      body && !("content-type" in headers)
        ? { ...headers, "content-type": "application/x-www-form-urlencoded" }
        : headers;
    return new Promise<{ status: number; location?: string; text: string }>((resolve, reject) => {
      const outgoing = httpRequest(
        { host: "127.0.0.1", port, method, path, headers: sent },
        (incoming) => {
          let text = "";
          incoming.setEncoding("utf8");
          incoming.on("data", (chunk: string) => (text += chunk));
          incoming.on("end", () =>
            resolve({
              status: incoming.statusCode ?? 0,
              location: incoming.headers.location,
              text,
            }),
          );
        },
      );
      outgoing.on("error", reject);
      outgoing.end(body);
    });
  }

  async function plainTokens(
    params: Record<string, string>,
    proof?: string,
    path = tokenPath,
    resource: string | null = mcpResource,
  ) {
    const response = await overHttp(
      "POST",
      path,
      { Host: tokenUrl.host, ...(proof ? { DPoP: proof } : {}) },
      new URLSearchParams({ ...params, ...(resource ? { resource } : {}) }).toString(),
    );
    expect(response.status, response.text).toBe(200);
    const tokens = bearerTokens.parse(JSON.parse(response.text));
    expect(tokens.token_type).toBe("Bearer");
    if (tokens.access_token.split(".").length === 3) {
      expect(tokenPart(tokens.access_token, 1)).not.toHaveProperty("cnf");
    }
    return tokens;
  }

  async function storedTokenBindings(clientId: string) {
    return {
      access: await db
        .select({ confirmation: oauthAccessTokens.confirmation })
        .from(oauthAccessTokens)
        .where(eq(oauthAccessTokens.clientId, clientId)),
      refresh: await db
        .select({ confirmation: oauthRefreshTokens.confirmation })
        .from(oauthRefreshTokens)
        .where(eq(oauthRefreshTokens.clientId, clientId)),
    };
  }

  async function expectNoBinding(clientId: string, kinds: ("access" | "refresh")[]) {
    const stored = await storedTokenBindings(clientId);
    for (const kind of kinds) {
      expect(stored[kind].length, `${kind} token rows`).toBeGreaterThan(0);
      expect(
        stored[kind].every(({ confirmation }) => confirmation === null),
        kind,
      ).toBe(true);
    }
  }

  async function approvedCode({ withResource = true } = {}) {
    const { cookie, userId, email } = await signIn();
    const { clientId } = await seedClient();
    if (withResource) {
      await db.insert(oauthClientResources).values({ clientId, resourceId: mcpResource });
    }
    const { location, verifier } = await authorize(
      clientId,
      cookie,
      withResource ? { resource: mcpResource } : {},
    );
    const code = await approve(location, cookie);
    const exchangeParams = {
      client_id: clientId,
      grant_type: "authorization_code",
      redirect_uri: redirectUri,
      code,
      code_verifier: verifier,
    };
    return { clientId, exchangeParams, userId, email };
  }

  it("serves who_am_i with a bearer token issued to a proof-carrying exchange", async () => {
    const { exchangeParams, userId, email } = await approvedCode();
    const proof = createDpopProofSigner();
    const { access_token: token } = await plainTokens(exchangeParams, proof(tokenUrl));
    const resource = new URL(MCP_PATH, await testApp.application.getUrl());
    const name = TOOL_REGISTRY.who_am_i.name;

    for (const revision of ["2025-11-25", "2026-07-28"] as const) {
      let toolStatus: number | undefined;
      const transport = new StreamableHTTPClientTransport(resource, {
        requestInit: { headers: { Authorization: `Bearer ${token}` } },
        fetch: async (input, init) => {
          const outgoing = new Request(input, init);
          const isToolCall =
            outgoing.method === "POST" &&
            (await outgoing.clone().text()).includes('"method":"tools/call"');
          const response = await fetch(outgoing);
          if (isToolCall) toolStatus = response.status;
          return response;
        },
      });
      const client = new Client(
        { name: "openjii-oauth-spec", version: "1.0" },
        { versionNegotiation: { mode: revision === "2025-11-25" ? "legacy" : { pin: revision } } },
      );
      try {
        await client.connect(transport);
        expect(transport.protocolVersion).toBe(revision);
        const result = await client.callTool({ name, arguments: {} });
        expect(toolStatus).toBe(200);
        expect(result.isError).not.toBe(true);
        expect(zWhoAmIOutput.parse(result.structuredContent).user).toMatchObject({
          id: userId,
          email,
        });
      } finally {
        await client.close();
      }

      const postTool = () =>
        testApp
          .post(MCP_PATH)
          .set("Accept", "application/json, text/event-stream")
          .set("MCP-Protocol-Version", revision)
          .set("MCP-Method", "tools/call")
          .set("MCP-Name", name)
          .send({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: {} } });
      const missing = await postTool().expect(401);
      const challenge = missing.get("WWW-Authenticate") ?? "";
      expect(challenge).toMatch(/^Bearer /);
      await postTool()
        .set("Authorization", `DPoP ${token}`)
        .set("DPoP", proof(resource, token))
        .expect(401, missing.text)
        .expect("WWW-Authenticate", challenge);
    }
  });

  it("answers a code exchange and its refreshes with a DPoP proof as plain bearer requests", async () => {
    const { clientId, exchangeParams } = await approvedCode();

    const issued = await plainTokens(exchangeParams, dpopProof());
    await expectNoBinding(clientId, ["refresh"]);
    const refreshParams = { client_id: clientId, grant_type: "refresh_token" };
    const refreshed = await plainTokens({ ...refreshParams, refresh_token: issued.refresh_token });
    await plainTokens({ ...refreshParams, refresh_token: refreshed.refresh_token }, dpopProof());
    await expectNoBinding(clientId, ["refresh"]);
  });

  it("answers a code exchange with a malformed DPoP proof as a plain bearer request", async () => {
    const { clientId, exchangeParams } = await approvedCode();

    await plainTokens(exchangeParams, "not-a-proof");
    await expectNoBinding(clientId, ["refresh"]);
  });

  async function approvedCodeNamingAKey(path = authorizePath) {
    const { cookie } = await signIn();
    const { clientId } = await seedClient();
    await db.insert(oauthClientResources).values({ clientId, resourceId: mcpResource });
    const { query, verifier } = authorizationParameters(clientId, { resource: mcpResource });
    query.set("dpop_jkt", "a".repeat(43));
    const authorized = await overHttp("GET", `${path}?${query}`, {
      cookie,
      origin: webOrigin,
      accept: "text/html",
      "sec-fetch-mode": "navigate",
    });
    expect(authorized.status).toBe(302);
    const location = new URL(authorized.location ?? "");
    expect(location.searchParams.has("dpop_jkt")).toBe(false);
    const code = await approve(location, cookie);
    const [stored] = await db
      .select({ value: verifications.value })
      .from(verifications)
      .where(eq(verifications.identifier, hash(code)));
    expect(stored.value).not.toContain("dpop_jkt");
    const exchangeParams = {
      client_id: clientId,
      grant_type: "authorization_code",
      redirect_uri: redirectUri,
      code,
      code_verifier: verifier,
    };
    return { clientId, exchangeParams };
  }

  it.each([
    ["with a DPoP proof", dpopProof],
    ["without a proof", () => undefined],
  ])(
    "handles an authorization request that names the app's key as a plain one, exchanged %s",
    async (_, proof) => {
      const { clientId, exchangeParams } = await approvedCodeNamingAKey();

      await plainTokens(exchangeParams, proof());
      await expectNoBinding(clientId, ["refresh"]);
    },
  );

  it("handles the authorize and token paths the router reaches through dot segments", async () => {
    const { clientId, exchangeParams } = await approvedCodeNamingAKey(
      `${auth.options.basePath}/oauth2/./authorize`,
    );

    await plainTokens(exchangeParams, dpopProof(), `${auth.options.basePath}/oauth2/x/../token`);
    await expectNoBinding(clientId, ["refresh"]);
  });

  it("binds neither stored token of a code exchanged with a DPoP proof and no resource", async () => {
    const { clientId, exchangeParams } = await approvedCode({ withResource: false });

    await plainTokens(exchangeParams, dpopProof(), tokenPath, null);
    const stored = await storedTokenBindings(clientId);
    expect(stored).toEqual({ access: [{ confirmation: null }], refresh: [{ confirmation: null }] });

    const again = await overHttp(
      "POST",
      tokenPath,
      { DPoP: dpopProof() },
      new URLSearchParams(exchangeParams).toString(),
    );
    expect(again.status).toBe(400);
    expect(JSON.parse(again.text)).toMatchObject({ error: "invalid_grant" });
  });

  const boundTokenRefusal = {
    error: "invalid_client",
    error_description:
      "This server issues bearer tokens only, and the app's metadata requires bound tokens.",
  };
  const navigation = { origin: webOrigin, accept: "text/html", "sec-fetch-mode": "navigate" };

  function publishMetadata(
    origin: string,
    document: Record<string, unknown>,
    status = 200,
  ): { clientId: string; fetches: () => number } {
    const clientId = `${origin}/oauth/client.json`;
    clientIds.push(clientId);
    let fetches = 0;
    nock(origin)
      .persist()
      .get("/oauth/client.json")
      .reply(() => {
        fetches += 1;
        return [
          status,
          {
            client_id: clientId,
            client_name: "Research app",
            redirect_uris: [redirectUri],
            token_endpoint_auth_method: "none",
            grant_types: ["authorization_code", "refresh_token"],
            response_types: ["code"],
            ...document,
          },
          { "cache-control": "no-store" },
        ];
      });
    return { clientId, fetches: () => fetches };
  }

  async function authorizeOverHttp(
    clientId: string,
    cookie?: string,
    edit: (query: URLSearchParams) => void = () => undefined,
  ) {
    const { query, verifier } = authorizationParameters(clientId, { resource: mcpResource });
    edit(query);
    const answer = await overHttp("GET", `${authorizePath}?${query}`, {
      ...(cookie ? { cookie } : {}),
      ...navigation,
    });
    return { answer, verifier };
  }

  async function redirectedTo(clientId: string, cookie: string) {
    const { answer, verifier } = await authorizeOverHttp(clientId, cookie);
    expect(answer.status, answer.text).toBe(302);
    return { location: new URL(answer.location ?? ""), verifier };
  }

  function expectRefusal(answer: { status: number; location?: string; text: string }) {
    expect(answer.status, answer.text).toBe(400);
    expect(answer.location).toBeUndefined();
    expect(JSON.parse(answer.text)).toEqual(boundTokenRefusal);
  }

  async function issuedCodes(clientId: string) {
    return db
      .select({ id: verifications.id })
      .from(verifications)
      .where(like(verifications.value, `%"client_id":"${clientId}"%`));
  }

  async function storedFlag(clientId: string) {
    return db
      .select({ dpopBoundAccessTokens: oauthClients.dpopBoundAccessTokens })
      .from(oauthClients)
      .where(eq(oauthClients.clientId, clientId));
  }

  it.each([
    ["before sign-in", "https://8.8.4.21", false],
    ["when the researcher is signed in", "https://8.8.4.26", true],
  ])(
    "refuses a first-contact app whose metadata requires bound tokens %s, after one fetch",
    async (_, origin, signedIn) => {
      const cookie = signedIn ? (await signIn()).cookie : undefined;
      const { clientId, fetches } = publishMetadata(origin, { dpop_bound_access_tokens: true });

      expectRefusal((await authorizeOverHttp(clientId, cookie)).answer);
      expect(fetches()).toBe(1);
      expect(await issuedCodes(clientId)).toEqual([]);
      expect(await storedFlag(clientId)).toEqual([{ dpopBoundAccessTokens: true }]);
    },
  );

  it("connects an app whose metadata does not require bound tokens after one fetch", async () => {
    const { cookie } = await signIn();
    const { clientId, fetches } = publishMetadata("https://8.8.4.22", {
      dpop_bound_access_tokens: false,
    });

    const { location, verifier } = await redirectedTo(clientId, cookie);
    expect(fetches()).toBe(1);
    expect(location.pathname).toBe("/oauth/consent");
    const code = await approve(location, cookie);
    await plainTokens({
      client_id: clientId,
      grant_type: "authorization_code",
      redirect_uri: redirectUri,
      code,
      code_verifier: verifier,
    });
    await expectNoBinding(clientId, ["refresh"]);
  });

  it("connects a stored app again once its metadata no longer requires bound tokens", async () => {
    const { cookie } = await signIn();
    const { clientId, fetches } = publishMetadata("https://8.8.4.23", {
      dpop_bound_access_tokens: false,
    });
    await seedClient({ clientId, clientDiscoveryId: "cimd", dpopBoundAccessTokens: true });

    const { location } = await redirectedTo(clientId, cookie);
    expect(fetches()).toBe(1);
    expect(location.pathname).toBe("/oauth/consent");
    expect(await storedFlag(clientId)).toEqual([{ dpopBoundAccessTokens: false }]);
  });

  it("answers an app whose metadata document is missing as an invalid client", async () => {
    const { cookie } = await signIn();
    const { clientId, fetches } = publishMetadata("https://8.8.4.24", {}, 404);

    const { answer } = await authorizeOverHttp(clientId, cookie);
    expect(answer.status, answer.text).toBe(400);
    expect(JSON.parse(answer.text)).toMatchObject({ error: "invalid_client" });
    expect(fetches()).toBe(1);
    expect(await storedFlag(clientId)).toEqual([]);
  });

  it.each([
    ["in the query", "https://8.8.4.27", "query"],
    ["in the fragment", "https://8.8.4.28", "fragment"],
  ])(
    "leaves the provider's own error for a first-contact app that requires bound tokens, %s",
    async (_, origin, mode) => {
      const { clientId } = publishMetadata(origin, { dpop_bound_access_tokens: true });

      const { answer } = await authorizeOverHttp(clientId, undefined, (query) => {
        query.set("response_type", "token");
        if (mode === "query") query.set("response_mode", "query");
      });
      expect(answer.status, answer.text).toBe(302);
      const location = new URL(answer.location ?? "");
      expect(`${location.origin}${location.pathname}`).toBe(redirectUri);
      const returned = new URLSearchParams(
        mode === "query" ? location.search : location.hash.slice(1),
      );
      expect(returned.get("error")).toBe("unsupported_response_type");
    },
  );

  it("judges a direct authorization form on the app in its form, not in its address", async () => {
    const { cookie } = await signIn();
    const required = await seedClient({ dpopBoundAccessTokens: true });
    const { clientId } = await seedClient();
    await db.insert(oauthClientResources).values({ clientId, resourceId: mcpResource });
    const { query } = authorizationParameters(clientId, { resource: mcpResource });

    const answer = await overHttp(
      "POST",
      `${authorizePath}?client_id=${encodeURIComponent(required.clientId)}`,
      { cookie, ...navigation },
      query.toString(),
    );
    expect(answer.status, answer.text).toBe(302);
    const location = new URL(answer.location ?? "");
    expect(location.pathname).toBe("/oauth/consent");
    expect(location.searchParams.get("client_id")).toBe(clientId);
  });

  it("sends an approved app whose flag turns on its code, which the token address refuses", async () => {
    const { cookie } = await signIn();
    const { clientId } = await seedClient();
    await db.insert(oauthClientResources).values({ clientId, resourceId: mcpResource });
    await approve((await redirectedTo(clientId, cookie)).location, cookie);
    await db
      .update(oauthClients)
      .set({ dpopBoundAccessTokens: true })
      .where(eq(oauthClients.clientId, clientId));

    const { location, verifier } = await redirectedTo(clientId, cookie);
    expect(`${location.origin}${location.pathname}`).toBe(redirectUri);
    const code = location.searchParams.get("code");
    if (!code) throw new Error("The approved app got no code");
    const exchanged = await overHttp(
      "POST",
      tokenPath,
      {},
      new URLSearchParams({
        client_id: clientId,
        grant_type: "authorization_code",
        redirect_uri: redirectUri,
        code,
        code_verifier: verifier,
        resource: mcpResource,
      }).toString(),
    );
    expect(exchanged.status, exchanged.text).toBe(400);
    expect(JSON.parse(exchanged.text)).toMatchObject({ error: "invalid_dpop_proof" });
  });

  it("refuses a stored app that requires bound tokens at authorize, consent and account choice", async () => {
    const { cookie } = await signIn();
    const required = await seedClient({ dpopBoundAccessTokens: true });
    await db.insert(oauthClientResources).values({
      clientId: required.clientId,
      resourceId: mcpResource,
    });
    expectRefusal((await authorizeOverHttp(required.clientId, cookie)).answer);

    const { clientId } = await seedClient();
    await db.insert(oauthClientResources).values({ clientId, resourceId: mcpResource });
    const { location } = await redirectedTo(clientId, cookie);
    expect(location.pathname).toBe("/oauth/consent");
    await db
      .update(oauthClients)
      .set({ dpopBoundAccessTokens: true })
      .where(eq(oauthClients.clientId, clientId));
    const signed = location.search.slice(1);
    const answers = {
      origin: webOrigin,
      accept: "application/json",
      "content-type": "application/json",
    };
    expectRefusal(
      await overHttp(
        "POST",
        `${auth.options.basePath}/oauth2/consent`,
        { cookie, ...answers },
        JSON.stringify({ accept: true, oauth_query: signed }),
      ),
    );
    expectRefusal(
      await overHttp(
        "POST",
        `${auth.options.basePath}/oauth2/continue`,
        { cookie, ...answers },
        JSON.stringify({ selected: true, oauth_query: signed }),
      ),
    );
    expect(await issuedCodes(clientId)).toEqual([]);
  });

  it.each(["consent", "continue"])(
    "neither fetches nor stores an app named in an unsigned %s request",
    async (endpoint) => {
      const { cookie } = await signIn();
      const { clientId, fetches } = publishMetadata("https://8.8.4.25", {
        dpop_bound_access_tokens: true,
      });
      const { query } = authorizationParameters(clientId, { resource: mcpResource });
      query.set("sig", "forged");

      const answer = await overHttp(
        "POST",
        `${auth.options.basePath}/oauth2/${endpoint}`,
        {
          cookie,
          origin: webOrigin,
          accept: "application/json",
          "content-type": "application/json",
        },
        JSON.stringify({ accept: true, selected: true, oauth_query: query.toString() }),
      );
      expect(answer.status, answer.text).toBe(400);
      expect(JSON.parse(answer.text)).toMatchObject({ error: "invalid_signature" });
      expect(fetches()).toBe(0);
      expect(await storedFlag(clientId)).toEqual([]);
    },
  );

  it.each(["GET", "POST"])(
    "refuses an app whose flag turns on while the researcher signs in, after a %s authorization",
    async (method) => {
      const { clientId } = await seedClient();
      await db.insert(oauthClientResources).values({ clientId, resourceId: mcpResource });
      const { query } = authorizationParameters(clientId, { resource: mcpResource });
      const started =
        method === "GET"
          ? await overHttp("GET", `${authorizePath}?${query}`, navigation)
          : await overHttp("POST", authorizePath, navigation, query.toString());
      expect(started.status, started.text).toBe(302);
      const login = new URL(started.location ?? "");
      expect(`${login.origin}${login.pathname}`).toBe(oauthLoginPage);

      await db
        .update(oauthClients)
        .set({ dpopBoundAccessTokens: true })
        .where(eq(oauthClients.clientId, clientId));
      const email = `${randomUUID()}@example.com`;
      await auth.api.sendVerificationOTP({ body: { email, type: "sign-in" } });
      const { otp } = await auth.api.getVerificationOTP({ query: { email, type: "sign-in" } });
      const resumed = await overHttp(
        "POST",
        `${auth.options.basePath}/sign-in/email-otp`,
        { origin: webOrigin, accept: "application/json", "content-type": "application/json" },
        JSON.stringify({ email, otp, oauth_query: login.search.slice(1) }),
      );
      expectRefusal(resumed);
      expect(await issuedCodes(clientId)).toEqual([]);
    },
  );
});
