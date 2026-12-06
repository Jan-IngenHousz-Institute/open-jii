import { toNodeHandler } from "better-auth/node";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { createServer, request as httpRequest } from "node:http";
import type { Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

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
  profiles,
  sql,
  verifications,
} from "@repo/database";

import { defaultOAuthScopes, mcpResource, MCP_SCOPES } from "./mcp.ts";
import { removeAuthorizationCodes } from "./oauth-consent-storage.ts";
import { auth } from "./server.ts";

const basePath = auth.options.basePath;
const webOrigin = process.env.NEXT_PUBLIC_BASE_URL ?? "http://localhost:3000";
const redirectUri = "https://research-app.example/callback";
const scopes = ["openid", "offline_access", MCP_SCOPES.read];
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

beforeAll(async () => {
  const handle = toNodeHandler(auth);
  server = createServer((incoming, outgoing) => {
    void handle(incoming, outgoing);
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

function authorize(clientId: string, cookie: string, scope: string | null = scopes.join(" ")) {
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
  return overHttp("GET", `/oauth2/authorize?${query}`, { cookie, ...navigation });
}

async function consentPage(clientId: string, cookie: string, scope?: string | null) {
  const answer = await authorize(clientId, cookie, scope);
  expect(answer.status, answer.text).toBe(302);
  const location = new URL(answer.location ?? "");
  expect(location.pathname).toBe("/oauth/consent");
  return location;
}

function choose(endpoint: "consent" | "continue", location: URL, cookie: string) {
  const body = { accept: true, selected: true, oauth_query: location.search.slice(1) };
  return overHttp("POST", `/oauth2/${endpoint}`, { cookie, ...answers }, JSON.stringify(body));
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

async function transactionId(database: Transaction) {
  const [{ xid }] = await database.execute<{ xid: string }>(
    sql`select pg_current_xact_id()::text as xid`,
  );
  return xid;
}

// Resolves once a statement waits on the given transaction's row locks, or the request answers
// without waiting.
async function waitForLockWaiter(xid: string, answered: () => boolean) {
  const watcher = createSecondaryDatabase();
  try {
    while (!answered()) {
      const waiting = await watcher.database.execute(
        sql`select 1 from pg_locks where locktype = 'transactionid' and not granted and transactionid::text = ${xid}`,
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
  hold: (tx: Transaction) => Promise<void>,
  send: () => Promise<Answer>,
  finish: (tx: Transaction) => Promise<void>,
) {
  const other = createSecondaryDatabase();
  try {
    let answer: Promise<Answer> | undefined;
    await other.database.transaction(async (tx) => {
      await hold(tx);
      const xid = await transactionId(tx);
      let answered = false;
      answer = send().finally(() => (answered = true));
      await waitForLockWaiter(xid, () => answered);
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
    expect(document).not.toHaveProperty("dpop_signing_alg_values_supported");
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
      (tx) => lockUserAccount(tx, userId, "update").then(() => undefined),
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
    const approved = await choose("consent", await consentPage(clientId, cookie), cookie);
    expect(approved.status, approved.text).toBe(200);
    const [approval] = await approvals(userId);

    const answer = await whileHeld(
      async (tx) => {
        await tx.delete(oauthConsents).where(eq(oauthConsents.id, approval.id));
      },
      () => authorize(clientId, cookie),
      (tx) => removeAuthorizationCodes(tx, userId, clientId),
    );

    expect(answer.status, answer.text).toBe(302);
    const location = new URL(answer.location ?? "");
    expect(`${location.origin}${location.pathname}`).toBe(redirectUri);
    expect(location.searchParams.get("error")).toBe("server_error");
    expect(location.searchParams.has("code")).toBe(false);
    expect(await issuedCodes(clientId)).toEqual([]);
  });
});
