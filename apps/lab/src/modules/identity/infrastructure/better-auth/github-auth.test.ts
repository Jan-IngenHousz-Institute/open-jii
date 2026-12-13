import { eq } from "drizzle-orm";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import type { Server } from "node:http";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";

import * as s from "../../../../db/schema.ts";
import { testDatabase } from "../../../../testing/database.ts";
import { TERMS_VERSION } from "../../core/models/terms-version.ts";
import { createAuth } from "./auth.server.ts";

let store: Awaited<ReturnType<typeof testDatabase>>;
let fixture: Server;
let fixtureOrigin: string;
let verifier = "";
let profile = {
  id: 90000101,
  login: "fixture-member",
  name: "Fixture operator",
  email: null as string | null,
  avatar_url: "https://avatars.githubusercontent.com/fixture",
};
let emails = [{ email: "primary@example.invalid", primary: true, verified: true }];
const origin = "http://localhost:3100";
const environment = {
  BETTER_AUTH_SECRET: "fixture-github-auth-only-7adab2df94a74115b8d2068b",
  BETTER_AUTH_URL: origin,
  AUTH_PROVIDERS: "github",
  AUTH_GITHUB_CLIENT_ID: "fixture-github-app",
  AUTH_GITHUB_CLIENT_SECRET: "fixture-client-secret",
  AUTH_GITHUB_ALLOWED_IDS: "90000101",
  AUTH_GITHUB_BOOTSTRAP_ADMIN_IDS: "90000101",
  BOOTSTRAP_ADMIN_EMAILS: "different@example.invalid",
  OPENJII_REQUIRED_ORG_ID: "oidc-only-org",
};
beforeEach(() => {
  profile = { ...profile, id: 90000101, login: "fixture-member", email: null };
  emails = [{ email: "primary@example.invalid", primary: true, verified: true }];
});
beforeAll(async () => {
  store = await testDatabase(5, true);
  fixture = createServer((request, response) => {
    async function respond() {
      response.setHeader("Content-Type", "application/json");
      if (request.url === "/login/oauth/access_token") {
        let body = "";
        for await (const chunk of request) body += chunk;
        const form = new URLSearchParams(body);
        verifier = form.get("code_verifier") ?? "";
        if (
          form.get("client_id") !== environment.AUTH_GITHUB_CLIENT_ID ||
          form.get("client_secret") !== environment.AUTH_GITHUB_CLIENT_SECRET ||
          form.get("redirect_uri") !== `${origin}/api/auth/callback/github`
        ) {
          response.statusCode = 400;
          response.end(JSON.stringify({ error: "invalid_client" }));
          return;
        }
        response.end(
          JSON.stringify({
            access_token: "fixture-github-token",
            token_type: "bearer",
            scope: "",
            expires_in: 28800,
            refresh_token: "fixture-refresh-token",
          }),
        );
      } else if (
        request.headers.authorization === "Bearer fixture-github-token" &&
        request.url === "/user"
      )
        response.end(JSON.stringify(profile));
      else if (
        request.headers.authorization === "Bearer fixture-github-token" &&
        request.url === "/user/emails"
      )
        response.end(JSON.stringify(emails));
      else {
        response.statusCode = 404;
        response.end("{}");
      }
    }
    void respond().catch(() => response.destroy());
  });
  fixture.listen(0, "127.0.0.1");
  await once(fixture, "listening");
  const address = fixture.address();
  if (!address || typeof address === "string") throw new Error("Fixture did not bind");
  fixtureOrigin = `http://127.0.0.1:${address.port}`;
  const fetch = globalThis.fetch;
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    if (["github.com", "api.github.com"].includes(url.hostname))
      return fetch(new Request(`${fixtureOrigin}${url.pathname}${url.search}`, request));
    return fetch(input, init);
  });
});
afterAll(async () => {
  vi.unstubAllGlobals();
  fixture?.close();
  await store?.dispose();
});
async function login(env: Record<string, string | undefined> = environment) {
  const auth = createAuth(env, store.db);
  const start = await auth.handler(
    new Request(`${origin}/api/auth/sign-in/social`, {
      method: "POST",
      headers: { Origin: origin, "Content-Type": "application/json" },
      body: JSON.stringify({
        provider: "github",
        callbackURL: "/",
        errorCallbackURL: "/login?error=access_denied",
      }),
    }),
  );
  expect(start.status).toBe(200);
  const url = new URL((await start.json()).url);
  expect(url.origin + url.pathname).toBe("https://github.com/login/oauth/authorize");
  expect(url.searchParams.get("scope") ?? "").toBe("");
  expect(url.searchParams.get("redirect_uri")).toBe(`${origin}/api/auth/callback/github`);
  expect(url.searchParams.get("code_challenge_method")).toBe("S256");
  const stateCookie = start.headers
    .getSetCookie()
    .map((value) => value.split(";")[0])
    .join("; ");
  const callback = await auth.handler(
    new Request(
      `${origin}/api/auth/callback/github?code=fixture-code&state=${url.searchParams.get("state")}`,
      { headers: { cookie: stateCookie } },
    ),
  );
  expect(createHash("sha256").update(verifier).digest("base64url")).toBe(
    url.searchParams.get("code_challenge"),
  );
  const cookie = callback.headers
    .getSetCookie()
    .filter((value) => value.startsWith("jii-assets.session_token="))
    .map((value) => value.split(";")[0])
    .join("; ");
  // These authentication fixtures represent users who accepted the contract.
  const signedIn = await auth.api.getSession({
    headers: new Headers({ cookie: cookie }),
  });
  if (signedIn)
    await store.db
      .insert(s.termsAcceptances)
      .values({ userId: signedIn.user.id, version: TERMS_VERSION })
      .onConflictDoNothing();
  return { auth, callback, cookie };
}
it("signs in an allowed GitHub App identity with verified email and a bootstrap ID approved but not administrator, without OIDC configuration or fabricated membership", async () => {
  const { auth, callback, cookie } = await login();
  expect(callback.status).toBe(302);
  expect(cookie).toMatch(/^jii-assets.session_token=/);
  const session = await auth.api.getSession({
    headers: new Headers({ cookie }),
  });
  // Creation-time promotion needs live JII membership, which GitHub cannot prove.
  expect(session?.user).toMatchObject({
    email: "primary@example.invalid",
    emailVerified: true,
    role: "user",
    accessStatus: "approved",
  });
  expect(session?.user.openjiiUserId).toBeNull();
  expect(session?.user.admittedOrgId).toBeNull();
});
it("keeps an approved membership independent of creation-only preapproval IDs", async () => {
  const { cookie } = await login();
  const restricted = createAuth({ ...environment, AUTH_GITHUB_ALLOWED_IDS: "90000001" }, store.db);
  const response = await restricted.handler(
    new Request(`${origin}/api/auth/get-session`, { headers: { cookie } }),
  );
  expect(response.status).toBe(200);
  expect((await response.json()).user.accessStatus).toBe("approved");
  await expect(
    restricted.api.listUsers({
      headers: new Headers({ cookie }),
      query: {},
    }),
  ).rejects.toThrow();
  const again = await login();
  expect(
    (
      await again.auth.api.getSession({
        headers: new Headers({ cookie: again.cookie }),
      })
    )?.user,
  ).toMatchObject({ role: "user", accessStatus: "approved" });
});
it("lets an unlisted verified identity sign in pending without promoting a matching email or handle", async () => {
  profile = { ...profile, id: 90000001 };
  emails = [
    {
      email: "pending-outsider@example.invalid",
      primary: true,
      verified: true,
    },
  ];
  const { auth, cookie } = await login({
    ...environment,
    BOOTSTRAP_ADMIN_EMAILS: "pending-outsider@example.invalid",
  });
  const current = await auth.api.getSession({
    headers: new Headers({ cookie }),
  });
  expect(current?.user).toMatchObject({
    role: "user",
    accessStatus: "pending",
  });
  await expect(auth.api.listUsers({ headers: new Headers({ cookie }), query: {} })).rejects.toThrow(
    "approval",
  );
  const response = await auth.handler(
    new Request(`${origin}/api/auth/update-user`, {
      method: "POST",
      headers: { cookie, Origin: origin, "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "forged",
        accessStatus: "approved",
        role: "admin",
      }),
    }),
  );
  expect(response.status).toBe(403);
  expect((await auth.api.getSession({ headers: new Headers({ cookie }) }))?.user.accessStatus).toBe(
    "pending",
  );
});

it("refuses an allowed bootstrap identity when GitHub cannot verify its selected email, including returning identities", async () => {
  emails = [{ email: "primary@example.invalid", primary: true, verified: false }];
  const count = (await store.db.select().from(s.session)).length;
  const { callback, cookie } = await login();
  expect(callback.headers.get("location")).toContain("/login");
  expect(cookie).toBe("");
  expect((await store.db.select().from(s.session)).length).toBe(count);
  profile = { ...profile, id: 90000002 };
  emails = [{ email: "unverified-new@example.invalid", primary: true, verified: false }];
  const rejected = await login({
    ...environment,
    AUTH_GITHUB_ALLOWED_IDS: "90000002",
    AUTH_GITHUB_BOOTSTRAP_ADMIN_IDS: "90000002",
  });
  expect(rejected.cookie).toBe("");
  expect(
    await store.db.select().from(s.user).where(eq(s.user.email, "unverified-new@example.invalid")),
  ).toHaveLength(0);
});
it("keeps additional allowed IDs as users despite matching the OIDC bootstrap email, and ignores browser-owned claims", async () => {
  profile = { ...profile, id: 90000003 };
  emails = [{ email: "different@example.invalid", primary: true, verified: true }];
  const { auth, cookie } = await login({
    ...environment,
    AUTH_GITHUB_ALLOWED_IDS: "90000101,90000003",
  });
  const session = await auth.api.getSession({
    headers: new Headers({ cookie }),
  });
  expect(session?.user.role).toBe("user");
  await auth.handler(
    new Request(`${origin}/api/auth/update-user`, {
      method: "POST",
      headers: { cookie, Origin: origin, "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Updated display name",
        role: "admin",
        openjiiUserId: "forged",
        admittedOrgId: "oidc-only-org",
        AUTH_GITHUB_BOOTSTRAP_ADMIN_IDS: "90000003",
      }),
    }),
  );
  const unchanged = await auth.api.getSession({
    headers: new Headers({ cookie }),
  });
  expect(unchanged?.user).toMatchObject({
    role: "user",
    openjiiUserId: null,
    admittedOrgId: null,
  });
  await expect(
    auth.api.listUsers({ headers: new Headers({ cookie }), query: {} }),
  ).rejects.toThrow();
});
it("refuses implicit same-email adoption and explicit linking to an existing openJII identity", async () => {
  const [existing] = await store.db
    .insert(s.user)
    .values({
      id: "existing-oidc",
      name: "Existing OIDC",
      email: "oidc-existing@example.invalid",
      emailVerified: true,
      role: "user",
      openjiiUserId: "oidc-subject",
      admittedOrgId: "institute",
    })
    .returning();
  await store.db.insert(s.account).values({
    id: "existing-oidc-account",
    userId: existing.id,
    accountId: "oidc-subject",
    providerId: "openjii",
  });
  profile = { ...profile, id: 90000004 };
  emails = [{ email: existing.email, primary: true, verified: true }];
  const collision = await login({
    ...environment,
    AUTH_GITHUB_ALLOWED_IDS: "90000004",
  });
  expect(collision.cookie).toBe("");
  expect(collision.callback.headers.get("location")).toContain("/login");
  expect(
    await store.db.select().from(s.account).where(eq(s.account.userId, existing.id)),
  ).toHaveLength(1);
  expect((await store.db.select().from(s.user).where(eq(s.user.id, existing.id)))[0]).toMatchObject(
    { role: "user", openjiiUserId: "oidc-subject" },
  );
  profile = { ...profile, id: 90000101 };
  emails = [{ email: "primary@example.invalid", primary: true, verified: true }];
  const admin = await login();
  const linked = await admin.auth.handler(
    new Request(`${origin}/api/auth/link-social`, {
      method: "POST",
      headers: {
        cookie: admin.cookie,
        Origin: origin,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ provider: "github", callbackURL: "/" }),
    }),
  );
  if (linked.status === 200) {
    const linkUrl = new URL((await linked.json()).url);
    const cookies = linked.headers
      .getSetCookie()
      .map((value) => value.split(";")[0])
      .join("; ");
    const finish = await admin.auth.handler(
      new Request(
        `${origin}/api/auth/callback/github?code=fixture-code&state=${linkUrl.searchParams.get("state")}`,
        { headers: { cookie: `${admin.cookie}; ${cookies}` } },
      ),
    );
    expect(finish.headers.get("location")).toContain("unable_to_link_account");
  } else expect([400, 401, 403]).toContain(linked.status);
});
it("keeps the saved role of a returning bootstrap ID, which only administrators change", async () => {
  profile = { ...profile, id: 90000005 };
  emails = [{ email: "second-admin@example.invalid", primary: true, verified: true }];
  const env = {
    ...environment,
    AUTH_GITHUB_ALLOWED_IDS: "90000101,90000005",
    AUTH_GITHUB_BOOTSTRAP_ADMIN_IDS: "90000101,90000005",
  };
  const second = await login(env);
  const session = await second.auth.api.getSession({
    headers: new Headers({ cookie: second.cookie }),
  });
  if (!session) throw new Error("Expected secondary account");
  expect(session.user).toMatchObject({
    role: "user",
    accessStatus: "approved",
  });
  for (const role of ["admin", "user"]) {
    // Stands in for an administrator's audited change in /admin/users.
    await store.db.update(s.user).set({ role }).where(eq(s.user.id, session.user.id));
    const returning = await login(env);
    expect(
      (
        await returning.auth.api.getSession({
          headers: new Headers({ cookie: returning.cookie }),
        })
      )?.user.role,
    ).toBe(role);
  }
});
it("rejects missing email verification and mismatched OAuth state without creating a session", async () => {
  emails = [];
  const count = (await store.db.select().from(s.session)).length;
  const rejected = await login();
  expect(rejected.cookie).toBe("");
  const response = await rejected.auth.handler(
    new Request(`${origin}/api/auth/callback/github?code=fixture-code&state=forged-state`),
  );
  expect(response.headers.get("location")).toContain("/login");
  expect(
    response.headers.getSetCookie().some((value) => value.startsWith("jii-assets.session_token=")),
  ).toBe(false);
  expect((await store.db.select().from(s.session)).length).toBe(count);
});
it("blocks stored GitHub sessions when the provider is disabled or an account has ambiguous provider ownership", async () => {
  const { auth, cookie } = await login();
  const disabled = createAuth(
    {
      ...environment,
      AUTH_PROVIDERS: "openjii",
      OPENJII_AUTH_URL: "https://api.example.invalid/api/v1/auth",
      OPENJII_ADMIN_ORG_ID: "1beb5413-3b39-4d16-81b9-87ea686dfb45",
      OPENJII_SESSION_COOKIE: "__Secure-better-auth.prod.session_token",
      OPENJII_LOGIN_URL: "https://app.example.invalid/login",
    },
    store.db,
  );
  expect(await disabled.api.getSession({ headers: new Headers({ cookie }) })).toBeNull();
  const current = await auth.api.getSession({
    headers: new Headers({ cookie }),
  });
  if (!current) throw new Error("Expected session before ambiguous ownership");
  await store.db.insert(s.account).values({
    id: "ambiguous-extra-provider",
    userId: current.user.id,
    providerId: "openjii",
    accountId: "extra-oidc-id",
  });
  try {
    expect(await auth.api.getSession({ headers: new Headers({ cookie }) })).toBeNull();
    await expect(
      auth.api.listUsers({ headers: new Headers({ cookie }), query: {} }),
    ).rejects.toThrow();
  } finally {
    await store.db.delete(s.account).where(eq(s.account.id, "ambiguous-extra-provider"));
  }
});

it("does not replenish saved OAuth credentials when a closed account tries signing in again", async () => {
  const { closeAccount } =
    await import("../../../privacy/application/use-cases/close-account/close-account.server.ts");
  const { domainTransaction } = await import("../../../../common/transaction.server.ts");
  profile = { ...profile, id: 910000123 };
  emails = [{ email: "closed-account@example.invalid", primary: true, verified: true }];
  const first = await login();
  const session = await first.auth.api.getSession({
    headers: new Headers({ cookie: first.cookie }),
  });
  if (!session) throw new Error("Expected closure fixture account");
  await domainTransaction(store.db, (tx) => closeAccount(tx, session.user.id));
  const returning = await login();
  expect(
    await returning.auth.api.getSession({
      headers: new Headers({ cookie: returning.cookie }),
    }),
  ).toBeNull();
  const [account] = await store.db
    .select()
    .from(s.account)
    .where(eq(s.account.userId, session.user.id));
  expect(account).toMatchObject({
    accessToken: null,
    refreshToken: null,
    idToken: null,
  });
});

it("refuses a removed GitHub subject even with a different verified email and creation-only admin preapproval", async () => {
  const { providerIdentityFingerprint } =
    await import("../repositories/admission.repository.server.ts");
  profile.id = 90000222;
  emails = [{ email: "new-primary@example.invalid", primary: true, verified: true }];
  await store.db.insert(s.retiredSignInIdentities).values({
    fingerprint: providerIdentityFingerprint("github", String(profile.id)),
    providerId: "github",
  });
  const result = await login({
    ...environment,
    AUTH_GITHUB_ALLOWED_IDS: String(profile.id),
    AUTH_GITHUB_BOOTSTRAP_ADMIN_IDS: String(profile.id),
  });
  expect(result.cookie).toBe("");
  expect(
    await store.db.select().from(s.user).where(eq(s.user.email, "new-primary@example.invalid")),
  ).toHaveLength(0);
});

it("keeps native GitHub callbacks on the same intentionally connected Lab account when openJII is disabled", async () => {
  profile.id = 90000333;
  emails = [{ email: "paired-github@example.invalid", primary: true, verified: true }];
  const first = await login();
  const current = await first.auth.api.getSession({
    headers: new Headers({ cookie: first.cookie }),
  });
  if (!current) throw new Error("Missing native Github fixture");
  const [github] = await store.db
    .select()
    .from(s.account)
    .where(eq(s.account.userId, current.user.id));
  const [openjii] = await store.db
    .insert(s.account)
    .values({
      id: "paired-openjii-account",
      providerId: "openjii",
      accountId: "paired-openjii-subject",
      userId: current.user.id,
    })
    .returning();
  await store.db.insert(s.accountConnections).values({
    userId: current.user.id,
    githubAccountId: github.id,
    openjiiAccountId: openjii.id,
  });
  const second = await login();
  expect(second.cookie).toMatch(/^jii-assets.session_token=/);
  expect(
    (
      await second.auth.api.getSession({
        headers: new Headers({ cookie: second.cookie }),
      })
    )?.user.id,
  ).toBe(current.user.id);
});

it("resolves the decimal GitHub subject stored by Better Auth 1.6.23 without creating another account", async () => {
  profile.id = 91000217;
  const email = "existing-github@example.invalid";
  emails = [{ email, primary: true, verified: true }];
  const userId = "existing-github-user";
  const account = {
    id: "existing-github-account",
    providerId: "github",
    accountId: "91000217",
    userId,
  };
  await store.db.insert(s.user).values({
    id: userId,
    email,
    emailVerified: true,
    name: profile.name,
    image: profile.avatar_url,
    accessStatus: "approved",
  });
  await store.db.insert(s.account).values({
    ...account,
    accessToken: "fixture-old-token",
    refreshToken: "fixture-old-refresh",
    accessTokenExpiresAt: new Date(0),
    scope: "",
  });
  const before = await store.db.$count(s.account);
  const { auth, cookie } = await login();
  const current = await auth.api.getSession({ headers: new Headers({ cookie }) });
  expect(current?.user).toMatchObject({ id: userId, accessStatus: "approved" });
  expect(await store.db.$count(s.account)).toBe(before);
  expect(await store.db.select().from(s.account).where(eq(s.account.userId, userId))).toMatchObject(
    [account],
  );
});
