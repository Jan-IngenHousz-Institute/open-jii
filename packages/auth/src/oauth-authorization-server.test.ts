import { runWithRequestState } from "@better-auth/core/context";
import { toNodeHandler } from "better-auth/node";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { createServer, request as httpRequest } from "node:http";
import type { Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { z } from "zod";

import type { Transaction } from "@repo/database";
import {
  createSecondaryDatabase,
  db,
  eq,
  like,
  lockUserAccount,
  oauthClientResources,
  oauthClients,
  oauthConsents,
  oauthRefreshTokens,
  profiles,
  sql,
  verifications,
} from "@repo/database";

import { agentWritesEnabled, defaultOAuthScopes, mcpResource, MCP_SCOPES } from "./mcp.ts";
import type { OAuthApprovalWrite } from "./oauth-approval-write.ts";
import { readOAuthApprovalWrite } from "./oauth-approval-write.ts";
import { removeAuthorizationCodes } from "./oauth-consent-storage.ts";
import { auth } from "./server.ts";

// postgres.js reads PGAPPNAME when the shared pool is created at import time.
// Other suites can be waiting on the same table lock.
const serverPool = vi.hoisted(() => {
  const name = `oauth-server-${crypto.randomUUID()}`;
  vi.stubEnv("PGAPPNAME", name);
  return name;
});

const basePath = auth.options.basePath;
const webOrigin = process.env.NEXT_PUBLIC_BASE_URL ?? "http://localhost:3000";
const redirectUri = "https://research-app.example/callback";
const scopes = ["openid", "offline_access", MCP_SCOPES.read];
const scopesWithProfile = [...scopes, "profile"];
const navigation = { origin: webOrigin, accept: "text/html", "sec-fetch-mode": "navigate" };
const answers = {
  origin: webOrigin,
  accept: "application/json",
  "content-type": "application/json",
};
const boundTokenRefusal = {
  error: "invalid_client",
  error_description:
    "This server issues bearer tokens only, and the app's metadata requires bound tokens.",
};

interface Answer {
  status: number;
  location?: string;
  text: string;
}

let server: Server;
let port: number;
const approvalWrites = new Map<string, OAuthApprovalWrite | undefined>();

beforeAll(async () => {
  vi.unstubAllEnvs();
  const handle = toNodeHandler(auth);
  // Each request gets its own request state, which Better Auth's endpoints then share.
  server = createServer((incoming, outgoing) => {
    void runWithRequestState(new WeakMap(), async () => {
      await handle(incoming, outgoing);
      const id = incoming.headers["x-test-request"];
      if (typeof id === "string") approvalWrites.set(id, await readOAuthApprovalWrite());
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("The auth server has no port");
  port = address.port;
});

afterAll(async () => {
  await new Promise<void>((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve())),
  );
});

function overHttp(method: string, path: string, headers: Record<string, string>, body?: string) {
  return new Promise<Answer>((resolve, reject) => {
    const outgoing = httpRequest(
      { host: "127.0.0.1", port, method, path: `${basePath}${path}`, headers },
      (incoming) => {
        let text = "";
        incoming.setEncoding("utf8");
        incoming.on("data", (chunk: string) => (text += chunk));
        incoming.on("end", () =>
          resolve({ status: incoming.statusCode ?? 0, location: incoming.headers.location, text }),
        );
      },
    );
    outgoing.on("error", reject);
    outgoing.end(body);
  });
}

function hash(value: string) {
  return createHash("sha256").update(value).digest("base64url");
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
  await db
    .insert(oauthClientResources)
    .values({ clientId: client.clientId, resourceId: mcpResource });
  return client.clientId;
}

function authorize(
  clientId: string,
  cookie: string,
  scope: string | null = scopes.join(" "),
  extra: Record<string, string | null | undefined> = {},
) {
  const query = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    ...(scope === null ? {} : { scope }),
    code_challenge: hash(randomBytes(32).toString("base64url")),
    code_challenge_method: "S256",
    state: randomUUID(),
    resource: mcpResource,
  });
  for (const [key, value] of Object.entries(extra)) {
    if (value === null) query.delete(key);
    else if (value !== undefined) query.set(key, value);
  }
  return overHttp("GET", `/oauth2/authorize?${query}`, { cookie, ...navigation });
}

async function consentPage(
  clientId: string,
  cookie: string,
  scope?: string | null,
  extra?: Record<string, string | null | undefined>,
) {
  const answer = await authorize(clientId, cookie, scope, extra);
  expect(answer.status, answer.text).toBe(302);
  const location = new URL(answer.location ?? "");
  expect(location.pathname).toBe("/oauth/consent");
  return location;
}

function choose(
  endpoint: "consent" | "continue",
  location: URL,
  cookie: string,
  request = "",
  scope?: string,
) {
  const body = { accept: true, selected: true, scope, oauth_query: location.search.slice(1) };
  const headers = { cookie, ...answers, ...(request ? { "x-test-request": request } : {}) };
  return overHttp("POST", `/oauth2/${endpoint}`, headers, JSON.stringify(body));
}

function postToken(params: Record<string, string>) {
  return overHttp(
    "POST",
    "/oauth2/token",
    { "content-type": "application/x-www-form-urlencoded" },
    new URLSearchParams(params).toString(),
  );
}

async function exchangeParams(
  clientId: string,
  cookie: string,
  scopes: string[],
  extra: Record<string, string | null | undefined> = {},
) {
  const verifier = randomBytes(32).toString("base64url");
  const location = await consentPage(clientId, cookie, scopes.join(" "), {
    ...extra,
    prompt: "consent",
    code_challenge: hash(verifier),
  });
  const approved = await choose("consent", location, cookie, "", scopes.join(" "));
  expect(approved.status, approved.text).toBe(200);
  const { url } = z.object({ url: z.string() }).parse(JSON.parse(approved.text));
  const code = new URL(url).searchParams.get("code");
  if (!code) throw new Error("The approval did not issue a code");
  return {
    client_id: clientId,
    grant_type: "authorization_code",
    redirect_uri: redirectUri,
    code,
    code_verifier: verifier,
  };
}

async function approvalWriteOf(request: string) {
  await vi.waitFor(() => expect(approvalWrites.has(request)).toBe(true));
  return approvalWrites.get(request);
}

async function approveFor(clientId: string, cookie: string, scope: string[] | null) {
  const location = await consentPage(clientId, cookie, scope?.join(" ") ?? null);
  const approved = await choose("consent", location, cookie);
  expect(approved.status, approved.text).toBe(200);
}

function expectServerError(answer: Answer) {
  expect(answer.status, answer.text).toBe(302);
  const location = new URL(answer.location ?? "");
  expect(`${location.origin}${location.pathname}`).toBe(redirectUri);
  expect(location.searchParams.get("error")).toBe("server_error");
  expect(location.searchParams.has("code")).toBe(false);
}

function issuedCodes(clientId: string) {
  return db
    .select({ id: verifications.id })
    .from(verifications)
    .where(like(verifications.value, `%"client_id":"${clientId}"%`));
}

function approvals(userId: string) {
  return db.select().from(oauthConsents).where(eq(oauthConsents.userId, userId));
}

async function backendPid(database: Pick<Transaction, "execute">) {
  const [{ pid }] = await database.execute<{ pid: number }>(sql`select pg_backend_pid() as pid`);
  return pid;
}

// Resolves once one of the auth server's pooled connections waits on the holder's locks, or the
// request answers without waiting.
async function waitForLockWaiter(holder: number, answered: () => boolean) {
  const watcher = createSecondaryDatabase();
  try {
    while (!answered()) {
      const waiting = await watcher.database.execute(
        sql`select 1 from pg_stat_activity
            where application_name = ${serverPool}
              and ${holder} = any(pg_blocking_pids(pid))`,
      );
      if (waiting.length) return;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
  } finally {
    await watcher.close();
  }
}

// Holds a transaction open on a second connection until the request under test waits on it.
async function whileHeld(
  hold: (tx: Transaction) => Promise<unknown>,
  send: () => Promise<Answer>,
  finish: (tx: Transaction) => Promise<unknown> = () => Promise.resolve(),
) {
  const other = createSecondaryDatabase();
  try {
    let answer: Promise<Answer> | undefined;
    await other.database.transaction(async (tx) => {
      await hold(tx);
      const holder = await backendPid(tx);
      let answered = false;
      answer = send().finally(() => (answered = true));
      await waitForLockWaiter(holder, () => answered);
      await finish(tx);
    });
    if (!answer) throw new Error("The request was never sent");
    return await answer;
  } finally {
    await other.close();
  }
}

describe("OAuth authorization server over HTTP", () => {
  it("publishes discovery without bound-token algorithms", async () => {
    const answer = await overHttp("GET", "/.well-known/oauth-authorization-server", {
      accept: "application/json",
    });

    expect(answer.status, answer.text).toBe(200);
    const document = JSON.parse(answer.text) as Record<string, unknown>;
    expect(document).toHaveProperty("authorization_endpoint");
    expect(z.array(z.string()).parse(document.scopes_supported).includes(MCP_SCOPES.write)).toBe(
      agentWritesEnabled,
    );
    expect(defaultOAuthScopes).not.toContain(MCP_SCOPES.write);
    expect(document).not.toHaveProperty("dpop_signing_alg_values_supported");
  });

  it("requires explicit opt-in and preserves the consent ID through refresh", async () => {
    const { cookie, userId } = await signIn();
    const requested = [...scopes, MCP_SCOPES.write];
    const clientId = await seedClient({ scopes: requested });
    const writeOnly = await authorize(clientId, cookie, MCP_SCOPES.write);
    expect(writeOnly.status).toBe(302);
    const target = new URL(writeOnly.location ?? "");
    expect(target.origin).toBe(new URL(redirectUri).origin);
    expect(target.searchParams.get("error")).toBe("invalid_scope");
    expect(target.searchParams.has("code")).toBe(false);
    if (!agentWritesEnabled) {
      const initial = await consentPage(clientId, cookie, requested.join(" "));
      expect(initial.searchParams.get("scope")).toBe(scopes.join(" "));
      const grant = await exchangeParams(clientId, cookie, scopes);
      const issued = await postToken(grant);
      const { refresh_token } = z
        .object({ refresh_token: z.string() })
        .parse(JSON.parse(issued.text));
      await db
        .update(oauthConsents)
        .set({ scopes: requested })
        .where(eq(oauthConsents.clientId, clientId));
      await db
        .update(oauthRefreshTokens)
        .set({ scopes: requested })
        .where(eq(oauthRefreshTokens.clientId, clientId));
      const renewed = await postToken({
        client_id: clientId,
        grant_type: "refresh_token",
        refresh_token,
      });
      expect(renewed.status).toBe(200);
      expect(JSON.parse(renewed.text)).toMatchObject({ scope: scopes.join(" ") });
      const rotated = z.object({ refresh_token: z.string() }).parse(JSON.parse(renewed.text));
      const explicit = await postToken({
        client_id: clientId,
        grant_type: "refresh_token",
        refresh_token: rotated.refresh_token,
        scope: requested.join(" "),
      });
      expect(explicit.status).toBe(200);
      expect(JSON.parse(explicit.text)).toMatchObject({ scope: scopes.join(" ") });
      const reauthorization = await authorize(clientId, cookie, requested.join(" "), {
        prompt: "none",
      });
      expect(new URL(reauthorization.location ?? "").searchParams.has("code")).toBe(true);
      return;
    }
    const page = await consentPage(clientId, cookie, requested.join(" "));
    expect((await choose("consent", page, cookie)).status).toBe(400);
    expect(await approvals(userId)).toHaveLength(0);
    const readOnly = await consentPage(clientId, cookie, requested.join(" "));
    expect((await choose("consent", readOnly, cookie, "", scopes.join(" "))).status).toBe(200);
    expect((await approvals(userId))[0].scopes).toEqual(scopes);
    for (const prompt of [undefined, "none"]) {
      const verifier = randomBytes(32).toString("base64url");
      const silent = await authorize(clientId, cookie, requested.join(" "), {
        prompt,
        code_challenge: hash(verifier),
      });
      const code = new URL(silent.location ?? "").searchParams.get("code");
      if (!code) throw new Error("Expected a read-only authorization code");
      const token = await postToken({
        client_id: clientId,
        grant_type: "authorization_code",
        redirect_uri: redirectUri,
        code,
        code_verifier: verifier,
      });
      expect(token.status).toBe(200);
      expect(JSON.parse(token.text)).toMatchObject({ scope: scopes.join(" ") });
    }
    const first = await postToken(await exchangeParams(clientId, cookie, requested));
    const [approval] = await approvals(userId);
    expect(approval.scopes).toContain(MCP_SCOPES.write);
    const check = (answer: Answer) => {
      expect(answer.status).toBe(200);
      const issued = z
        .object({ access_token: z.string(), refresh_token: z.string() })
        .parse(JSON.parse(answer.text));
      const claims = JSON.parse(
        Buffer.from(issued.access_token.split(".")[1], "base64url").toString("utf8"),
      ) as Record<string, unknown>;
      expect(claims.openjii_grant_id).toBe(approval.id);
      expect(claims.openjii_grant_version).toBe(approval.writeGrantVersion);
      expect(claims.scope).toContain(MCP_SCOPES.write);
      return issued.refresh_token;
    };
    const rotated = check(
      await postToken({
        client_id: clientId,
        grant_type: "refresh_token",
        refresh_token: check(first),
      }),
    );
    const renewed = await consentPage(clientId, cookie, requested.join(" "), { prompt: "consent" });
    const narrowed = await choose("consent", renewed, cookie, "", scopes.join(" "));
    expect(narrowed.status).toBe(200);
    expect((await approvals(userId))[0].scopes).toEqual(scopes);
    const withdrawn = await postToken({
      client_id: clientId,
      grant_type: "refresh_token",
      refresh_token: rotated,
    });
    expect(withdrawn.status).toBe(400);
    expect((await approvals(userId))[0].writeGrantVersion).toBe(approval.writeGrantVersion + 1);
    await exchangeParams(clientId, cookie, requested);
    expect((await approvals(userId))[0].writeGrantVersion).toBe(approval.writeGrantVersion + 2);
  });

  it("asks for the default scopes when an authorization names none", async () => {
    const { cookie } = await signIn();
    const clientId = await seedClient();

    const location = await consentPage(clientId, cookie, null);

    expect(location.searchParams.get("scope")).toBe(defaultOAuthScopes.join(" "));
  });

  it("refuses a stored app that requires bound tokens at authorize, consent and account choice", async () => {
    const { cookie } = await signIn();
    const required = await seedClient({ dpopBoundAccessTokens: true });
    const refused = await authorize(required, cookie);
    expect(refused.status, refused.text).toBe(400);
    expect(refused.location).toBeUndefined();
    expect(JSON.parse(refused.text)).toEqual(boundTokenRefusal);

    const clientId = await seedClient();
    const location = await consentPage(clientId, cookie);
    await db
      .update(oauthClients)
      .set({ dpopBoundAccessTokens: true })
      .where(eq(oauthClients.clientId, clientId));
    for (const endpoint of ["consent", "continue"] as const) {
      const answer = await choose(endpoint, location, cookie);
      expect(answer.status, answer.text).toBe(400);
      expect(JSON.parse(answer.text)).toEqual(boundTokenRefusal);
    }
    expect(await issuedCodes(clientId)).toEqual([]);
  });

  it("refuses a signed-in researcher who registers an app or a resource", async () => {
    const { cookie } = await signIn();
    const registration = JSON.stringify({ redirect_uris: [redirectUri], client_name: "Mine" });

    const answer = await overHttp(
      "POST",
      "/oauth2/create-client",
      { cookie, ...answers },
      registration,
    );
    expect(answer.status, answer.text).toBe(401);
    await expect(
      auth.api.adminCreateOAuthResource({
        headers: new Headers({ cookie }),
        body: { identifier: `https://resource.example/${randomUUID()}` },
      }),
    ).rejects.toMatchObject({ statusCode: 401 });
  });

  it("refuses an approval from an account whose closure commits first", async () => {
    const { cookie, userId } = await signIn();
    const clientId = await seedClient();
    const location = await consentPage(clientId, cookie);

    const answer = await whileHeld(
      (tx) => lockUserAccount(tx, userId, "update"),
      () => choose("consent", location, cookie),
      async (tx) => {
        const deletedAt = new Date();
        await tx
          .insert(profiles)
          .values({ userId, firstName: "Closed", lastName: "Account", deletedAt })
          .onConflictDoUpdate({ target: profiles.userId, set: { deletedAt } });
        await tx.delete(oauthConsents).where(eq(oauthConsents.userId, userId));
      },
    );

    expect(answer.status, answer.text).toBe(403);
    expect(JSON.parse(answer.text)).toMatchObject({ error: "access_denied" });
    expect(await approvals(userId)).toEqual([]);
    expect(await issuedCodes(clientId)).toEqual([]);
  });

  it("answers the app with an OAuth error when its approval is removed while a code is issued", async () => {
    const { cookie, userId } = await signIn();
    const clientId = await seedClient();
    await approveFor(clientId, cookie, scopes);
    const [approval] = await approvals(userId);

    const answer = await whileHeld(
      (tx) => tx.delete(oauthConsents).where(eq(oauthConsents.id, approval.id)),
      () => authorize(clientId, cookie),
      (tx) => removeAuthorizationCodes(tx, userId, clientId),
    );

    expectServerError(answer);
    expect(await issuedCodes(clientId)).toEqual([]);
  });

  it("refuses a code when the app is disconnected and approved again for less before the code is stored", async () => {
    const { cookie, userId } = await signIn();
    const clientId = await seedClient({ scopes: scopesWithProfile });
    await approveFor(clientId, cookie, scopesWithProfile);
    const [approval] = await approvals(userId);

    // The provider reads the approval without a lock; the code write waits on the table lock.
    const answer = await whileHeld(
      (tx) => tx.execute(sql`lock table oauth_consents in exclusive mode`),
      () => authorize(clientId, cookie, scopesWithProfile.join(" ")),
      async (tx) => {
        await tx.delete(oauthConsents).where(eq(oauthConsents.id, approval.id));
        await removeAuthorizationCodes(tx, userId, clientId);
        await tx.insert(oauthConsents).values({ ...approval, id: undefined, scopes });
      },
    );

    expectServerError(answer);
    expect((await approvals(userId)).map((entry) => entry.scopes)).toEqual([scopes]);
    expect(await issuedCodes(clientId)).toEqual([]);
  });

  it("refuses a code when the approval is narrowed in place while the code is stored", async () => {
    const { cookie, userId } = await signIn();
    const clientId = await seedClient({ scopes: scopesWithProfile });
    await approveFor(clientId, cookie, scopesWithProfile);
    const [approval] = await approvals(userId);
    const before = await issuedCodes(clientId);

    const answer = await whileHeld(
      (tx) => tx.update(oauthConsents).set({ scopes }).where(eq(oauthConsents.id, approval.id)),
      () => authorize(clientId, cookie, scopesWithProfile.join(" ")),
    );

    expectServerError(answer);
    expect((await approvals(userId)).map((entry) => entry.scopes)).toEqual([scopes]);
    expect(await issuedCodes(clientId)).toEqual(before);
  });

  it("issues a code for an authorization with no scope once the default scopes are approved", async () => {
    const { cookie } = await signIn();
    const clientId = await seedClient();
    await approveFor(clientId, cookie, null);

    const answer = await authorize(clientId, cookie, null);

    expect(answer.status, answer.text).toBe(302);
    const location = new URL(answer.location ?? "");
    expect(`${location.origin}${location.pathname}`).toBe(redirectUri);
    expect(location.searchParams.get("code")).toBeTruthy();
  });

  it("withdraws the previous refresh token and unspent code when an approval narrows", async () => {
    const { cookie } = await signIn();
    const clientId = await seedClient({ scopes: scopesWithProfile });
    const issued = await postToken(await exchangeParams(clientId, cookie, scopesWithProfile));
    expect(issued.status, issued.text).toBe(200);
    const tokens = z.object({ refresh_token: z.string() }).parse(JSON.parse(issued.text));
    const previousCode = await exchangeParams(clientId, cookie, scopesWithProfile);

    const newCode = await exchangeParams(clientId, cookie, scopes);

    const refreshed = await postToken({
      client_id: clientId,
      grant_type: "refresh_token",
      refresh_token: tokens.refresh_token,
    });
    const exchanged = await postToken(previousCode);
    for (const refused of [refreshed, exchanged]) {
      expect(refused.status).toBe(400);
      expect(JSON.parse(refused.text)).toMatchObject({ error: "invalid_grant" });
    }

    const current = await postToken(newCode);
    expect(current.status, current.text).toBe(200);
    expect(JSON.parse(current.text)).toMatchObject({ scope: scopes.join(" ") });
  });

  it.each(["the resource", "a stored userinfo claim"])(
    "withdraws earlier codes when an approval drops %s",
    async (permission) => {
      const { cookie, userId } = await signIn();
      const clientId = await seedClient();
      const previousCode = await exchangeParams(clientId, cookie, scopes, {
        resource: mcpResource,
      });
      if (permission === "a stored userinfo claim") {
        const [approval] = await approvals(userId);
        await db
          .update(oauthConsents)
          .set({ requestedUserInfoClaims: ["name"] })
          .where(eq(oauthConsents.id, approval.id));
        const claims = JSON.stringify({ userinfo: { name: null } });
        const codeRow = eq(verifications.identifier, hash(previousCode.code));
        const [stored] = await db
          .select({ value: verifications.value })
          .from(verifications)
          .where(codeRow);
        const value = z.looseObject({ query: z.looseObject({}) }).parse(JSON.parse(stored.value));
        await db
          .update(verifications)
          .set({ value: JSON.stringify({ ...value, query: { ...value.query, claims } }) })
          .where(codeRow);
      }
      const newCode = await exchangeParams(clientId, cookie, scopes, {
        resource: permission === "the resource" ? null : mcpResource,
      });

      const refused = await postToken(previousCode);
      expect(refused.status).toBe(400);
      expect(JSON.parse(refused.text)).toMatchObject({ error: "invalid_grant" });
      const current = await postToken(newCode);
      expect(current.status, current.text).toBe(200);
    },
  );

  it("withdraws an opaque access token without a refresh token when an approval narrows", async () => {
    const { cookie } = await signIn();
    const clientId = await seedClient({ scopes: scopesWithProfile });
    const code = await exchangeParams(clientId, cookie, ["openid", MCP_SCOPES.read, "profile"], {
      resource: null,
    });
    const issued = await postToken(code);
    expect(issued.status, issued.text).toBe(200);
    const tokens = z.object({ access_token: z.string() }).parse(JSON.parse(issued.text));
    expect(tokens.access_token).not.toContain(".");
    const userInfo = () =>
      overHttp("GET", "/oauth2/userinfo", { authorization: `Bearer ${tokens.access_token}` });
    expect((await userInfo()).status).toBe(200);

    await exchangeParams(clientId, cookie, ["openid", MCP_SCOPES.read], { resource: null });

    expect((await userInfo()).status).toBe(401);
  });

  it("refuses to store a refresh of a grant that narrows while the refresh is in flight", async () => {
    const { cookie, userId } = await signIn();
    const clientId = await seedClient({ scopes: scopesWithProfile });
    const issued = await postToken(await exchangeParams(clientId, cookie, scopesWithProfile));
    expect(issued.status, issued.text).toBe(200);
    const { refresh_token } = z
      .object({ refresh_token: z.string() })
      .parse(JSON.parse(issued.text));
    const [approval] = await approvals(userId);

    const refused = await whileHeld(
      (tx) =>
        tx.select().from(oauthConsents).where(eq(oauthConsents.id, approval.id)).for("update"),
      () => postToken({ client_id: clientId, grant_type: "refresh_token", refresh_token }),
      (tx) => tx.update(oauthConsents).set({ scopes }).where(eq(oauthConsents.id, approval.id)),
    );

    expect(refused.status).toBe(400);
    expect(JSON.parse(refused.text)).toMatchObject({ error: "invalid_grant" });
  });

  it("returns not found for a malformed consent ID", async () => {
    const { cookie } = await signIn();
    const id = "not-a-uuid";
    const found = await overHttp("GET", `/oauth2/get-consent?id=${id}`, { cookie, ...answers });
    const removed = await overHttp(
      "POST",
      "/oauth2/delete-consent",
      { cookie, ...answers },
      JSON.stringify({ id }),
    );

    expect(found.status).toBe(404);
    expect(removed.status).toBe(404);
  });

  it("accepts PostgreSQL UUID spellings when finding and removing an approval", async () => {
    const { cookie, userId } = await signIn();
    const clientId = await seedClient();
    await approveFor(clientId, cookie, scopes);
    const [{ id }] = await approvals(userId);
    const compact = id.split("-").join("");
    const inBraces = `{${compact.replace(/(.{4})(?!$)/g, "$1-").toUpperCase()}}`;

    for (const spelling of [id.toUpperCase(), compact, inBraces]) {
      const found = await overHttp(
        "GET",
        `/oauth2/get-consent?${new URLSearchParams({ id: spelling })}`,
        {
          cookie,
          ...answers,
        },
      );
      expect(found.status, found.text).toBe(200);
      expect(JSON.parse(found.text)).toMatchObject({ id });
    }

    const removed = await overHttp(
      "POST",
      "/oauth2/delete-consent",
      { cookie, ...answers },
      JSON.stringify({ id: compact }),
    );
    expect(removed.status, removed.text).toBe(200);
  });
});

describe("the approval write reports what it changed to the request that made it", () => {
  async function approve(
    clientId: string,
    cookie: string,
    scope: string[],
    extra?: Record<string, string>,
  ) {
    const request = randomUUID();
    const location = await consentPage(clientId, cookie, scope.join(" "), extra);
    const answer = await choose("consent", location, cookie, request);
    expect(answer.status, answer.text).toBe(200);
    return approvalWriteOf(request);
  }

  it("reports a first approval with no scopes before it", async () => {
    const { cookie, userId } = await signIn();
    const clientId = await seedClient();

    const write = await approve(clientId, cookie, scopes);

    const [approval] = await approvals(userId);
    expect(write?.writeId).toMatch(/^\d+$/);
    expect(write).toEqual({
      writeId: write?.writeId,
      approvalId: approval.id,
      userId,
      clientId,
      created: true,
      scopesBefore: [],
      scopesAfter: scopes,
      savedAt: approval.updatedAt,
    });
  });

  it("accepts overlapping first approvals and reports only one creation", async () => {
    const { cookie } = await signIn();
    const clientId = await seedClient();
    const page = await consentPage(clientId, cookie);
    const requests = [randomUUID(), randomUUID()];

    const answers = await Promise.all(
      requests.map((request) => choose("consent", page, cookie, request)),
    );

    for (const answer of answers) expect(answer.status, answer.text).toBe(200);
    const writes = await Promise.all(requests.map(approvalWriteOf));
    expect(writes[0]?.approvalId).toBe(writes[1]?.approvalId);
    expect(writes.map((write) => write?.scopesBefore.length).sort()).toEqual([0, scopes.length]);
  });

  it("reports an upgrade with the narrower scopes before it", async () => {
    const { cookie, userId } = await signIn();
    const clientId = await seedClient({ scopes: scopesWithProfile });
    const first = await approve(clientId, cookie, scopes);

    const upgrade = await approve(clientId, cookie, scopesWithProfile);

    const [approval] = await approvals(userId);
    expect(upgrade).toMatchObject({
      approvalId: approval.id,
      created: false,
      scopesBefore: scopes,
      scopesAfter: scopesWithProfile,
      savedAt: approval.updatedAt,
    });
    expect(upgrade?.writeId).not.toBe(first?.writeId);
  });

  it("reports a re-approval that changes no scope with equal scopes before and after", async () => {
    const { cookie } = await signIn();
    const clientId = await seedClient();
    await approve(clientId, cookie, scopes);

    const again = await approve(clientId, cookie, scopes, { prompt: "consent" });

    expect(again).toMatchObject({ created: false, scopesBefore: scopes, scopesAfter: scopes });
  });

  it("gives each of two overlapping requests only its own write", async () => {
    const { cookie, userId } = await signIn();
    const clientId = await seedClient({ scopes: scopesWithProfile });
    await approve(clientId, cookie, scopes);
    const [approval] = await approvals(userId);
    const upgradePage = await consentPage(clientId, cookie, scopesWithProfile.join(" "));
    const narrowPage = await consentPage(clientId, cookie, scopes.join(" "), { prompt: "consent" });
    let narrowing: Promise<Answer> | undefined;

    const upgrading = await whileHeld(
      (tx) =>
        tx.select().from(oauthConsents).where(eq(oauthConsents.id, approval.id)).for("update"),
      () => choose("consent", upgradePage, cookie, "upgrade"),
      () => {
        narrowing = choose("consent", narrowPage, cookie, "narrow");
        return Promise.resolve();
      },
    );
    expect(upgrading.status, upgrading.text).toBe(200);
    expect((await narrowing)?.status).toBe(200);

    const upgrade = await approvalWriteOf("upgrade");
    const narrow = await approvalWriteOf("narrow");
    expect(upgrade).toMatchObject({ scopesBefore: scopes, scopesAfter: scopesWithProfile });
    expect(narrow).toMatchObject({ scopesBefore: scopesWithProfile, scopesAfter: scopes });
    expect(narrow?.writeId).not.toBe(upgrade?.writeId);
  });
});
