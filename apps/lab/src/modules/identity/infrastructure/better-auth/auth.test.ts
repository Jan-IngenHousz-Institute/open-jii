import { eq } from "drizzle-orm";
import { once } from "node:events";
import { createServer } from "node:http";
import type { Server } from "node:http";
import { afterAll, beforeAll, expect, it, vi } from "vitest";

import { hostedFixture } from "../../../../../scripts/hosted-fixture.ts";
import * as s from "../../../../db/schema.ts";
import { testDatabase } from "../../../../testing/database.ts";
import {
  JII_ORGANIZATION_ID as JII,
  JII_TESTING_ORGANIZATION_ID as testing,
} from "../../core/models/jii-organization.ts";
import { TERMS_VERSION } from "../../core/models/terms-version.ts";
import { takeObservedAdministrationRefusals } from "./admin-membership.server.ts";
import { createAuth } from "./auth.server.ts";

let store: Awaited<ReturnType<typeof testDatabase>>;
let provider: Server;
let issuer: string;
let sessionChecks = 0;
let upstreamUnavailable = false;
let upstreamStatus = 503;
let jiiRole = "member";
let roleUnavailable = false;
let profile: {
  sub: string;
  email: string;
  name: string;
  orgs: string[];
  registered: boolean;
  email_verified?: boolean;
} = {
  sub: "fixture-researcher",
  email: "researcher@example.invalid",
  name: "Researcher",
  orgs: ["institute", JII],
  registered: false,
  email_verified: true,
};
const appUrl = "http://localhost:3100";
const baseEnv = {
  BETTER_AUTH_SECRET: "fixture-only-7adab2df94a74115b8d2068b682be364",
  BETTER_AUTH_URL: appUrl,
  BOOTSTRAP_ADMIN_EMAILS: "researcher@example.invalid",
};
const remoteCookie = "better-auth.dev.session_token=fixture-remote-cookie";
// Administration also sends the request's own openJII session cookie.
const withRemote = (cookie: string) => new Headers({ cookie: `${cookie}; ${remoteCookie}` });
function openjiiEnv() {
  return {
    AUTH_PROVIDERS: "openjii",
    OPENJII_AUTH_URL: issuer,
    OPENJII_ADMIN_ORG_ID: JII,
    OPENJII_SESSION_COOKIE: "better-auth.dev.session_token",
    OPENJII_LOGIN_URL: "http://localhost:3000/login",
  };
}
beforeAll(async () => {
  store = await testDatabase(5, true);
  provider = createServer((request, response) => {
    response.setHeader("Content-Type", "application/json");
    if (upstreamUnavailable) {
      response.statusCode = upstreamStatus;
      response.end("private-upstream-answer");
      return;
    }
    if (request.url?.startsWith("/get-session")) sessionChecks++;
    if (request.headers.cookie !== remoteCookie) {
      response.end("null");
      return;
    }
    if (request.url === "/get-session?disableCookieCache=true&disableRefresh=true")
      response.end(
        JSON.stringify({
          session: {
            userId: profile.sub,
            expiresAt: new Date(Date.now() + 86400000).toISOString(),
            token: "never-store-remote-token",
          },
          user: {
            id: profile.sub,
            email: profile.email,
            name: profile.name,
            emailVerified: profile.email_verified,
            image: null,
            registered: profile.registered,
          },
        }),
      );
    else if (request.url?.startsWith("/organization/get-active-member-role?")) {
      const org = new URL(request.url, "http://localhost").searchParams.get("organizationId");
      if (roleUnavailable) {
        response.statusCode = 500;
        response.end("{}");
      } else if (profile.orgs.includes(org ?? ""))
        response.end(JSON.stringify({ role: org === JII ? jiiRole : "member" }));
      else {
        response.statusCode = 403;
        response.end(JSON.stringify({ code: "YOU_ARE_NOT_A_MEMBER_OF_THIS_ORGANIZATION" }));
      }
    } else {
      response.statusCode = 404;
      response.end("{}");
    }
  });
  provider.listen(0, "127.0.0.1");
  await once(provider, "listening");
  const address = provider.address();
  if (!address || typeof address === "string") throw new Error("No mock address");
  issuer = `http://127.0.0.1:${address.port}`;
});
afterAll(async () => {
  provider?.close();
  await store?.dispose();
});
it("uses only the session plugin and native administrator and cookie integration", () => {
  const auth = createAuth({ ...baseEnv, ...openjiiEnv() }, store.db);
  expect(auth.options.plugins?.map((plugin) => plugin.id)).toEqual([
    "admin",
    "openjii-connect",
    "openjii-session",
    "tanstack-start-cookies",
  ]);
});
it("derives native auth trust only from the configured Lab canonical origin", async () => {
  const origin = "https://lab.openjii.org";
  const auth = createAuth(
    {
      ...baseEnv,
      ...hostedFixture,
      NODE_ENV: "production",
      AUTH_PROVIDERS: "github",
      AUTH_GITHUB_CLIENT_ID: "lab-origin-fixture",
      AUTH_GITHUB_CLIENT_SECRET: "lab-origin-fixture",
    },
    store.db,
  );
  expect(auth.options.appName).toBe("openJII Lab");
  const context = await auth.$context;
  expect(context.baseURL).toBe(`${origin}/api/auth`);
  expect(new Set(context.trustedOrigins)).toEqual(new Set([origin]));
  expect(context.isTrustedOrigin(origin)).toBe(true);
  for (const retired of [
    "https://equipment.openjii.org",
    "https://fixture.cloudfront.net",
    "https://lab.openjii.org.attacker.invalid",
    "http://lab.openjii.org",
  ]) {
    expect(context.isTrustedOrigin(retired)).toBe(false);
  }
});
async function login(
  requiredOrg = "",
  bootstrapEmails = baseEnv.BOOTSTRAP_ADMIN_EMAILS,
  providerEnvironment: Record<string, string> = {},
) {
  const auth = createAuth(
    {
      ...baseEnv,
      ...openjiiEnv(),
      OPENJII_REQUIRED_ORG_ID: requiredOrg,
      BOOTSTRAP_ADMIN_EMAILS: bootstrapEmails,
      ...providerEnvironment,
    },
    store.db,
  );
  const callback = await auth.handler(
    new Request(`${appUrl}/api/auth/sign-in/openjii`, {
      method: "POST",
      headers: {
        Origin: appUrl,
        "Content-Type": "application/json",
        cookie: remoteCookie,
      },
      body: JSON.stringify({ redirect: "/" }),
    }),
  );
  const cookie = callback.headers
    .getSetCookie()
    .filter((value) => value.startsWith("jii-assets.session_token="))
    .map((value) => value.split(";")[0])
    .join("; ");
  const signedIn = await auth.api.getSession({
    headers: new Headers({ cookie }),
  });
  if (signedIn)
    await store.db
      .insert(s.termsAcceptances)
      .values({ userId: signedIn.user.id, version: TERMS_VERSION })
      .onConflictDoNothing();
  return { auth, callback, cookie };
}
it("uses a verified openJII session with cookie isolation and bootstrap admin promotion", async () => {
  const { auth, callback, cookie } = await login("institute");
  expect(callback.status).toBe(200);
  expect(cookie).toMatch(/^jii-assets\.session_token=/);
  const session = await auth.api.getSession({
    headers: new Headers({ cookie }),
  });
  expect(session?.user.role).toBe("admin");
  expect(session?.user.openjiiUserId).toBe("fixture-researcher");
  expect(session?.user.registered).toBe(false);
  expect(session?.user.admittedOrgId).toBe("institute");
});
it("lets a non-member sign in pending even with an organisation auto-approval rule", async () => {
  profile = {
    ...profile,
    sub: "fixture-outsider",
    email: "outsider@example.invalid",
    orgs: [],
  };
  const { auth, cookie } = await login("institute");
  expect((await auth.api.getSession({ headers: new Headers({ cookie }) }))?.user).toMatchObject({
    accessStatus: "pending",
    role: "user",
    admittedOrgId: "",
  });
});

it("keeps unapproved openJII accounts pending when org auto-approval is unset and bans revoke sessions", async () => {
  const { auth, callback, cookie } = await login();
  expect(callback.status).toBe(200);
  const session = await auth.api.getSession({
    headers: new Headers({ cookie }),
  });
  expect(session?.user.role).toBe("user");
  if (!session) throw new Error("Missing user session");
  await expect(
    auth.api.listUsers({ headers: new Headers({ cookie }), query: {} }),
  ).rejects.toThrow();
  const adminLogin = await (async () => {
    profile = {
      ...profile,
      sub: "fixture-researcher",
      email: "researcher@example.invalid",
      orgs: ["institute", JII],
    };
    return login();
  })();
  const headers = withRemote(adminLogin.cookie);
  const users = await auth.api.listUsers({ headers, query: {} });
  expect(users.total).toBe(2);
  await auth.api.banUser({
    headers,
    body: { userId: session.user.id, banReason: "Fixture ban" },
  });
  expect(await auth.api.getSession({ headers: new Headers({ cookie }) })).toBeNull();
  await auth.api.unbanUser({ headers, body: { userId: session.user.id } });
  await auth.api.setRole({
    headers,
    body: { userId: session.user.id, role: "admin" },
  });
  expect((await store.db.select().from(s.user).where(eq(s.user.id, session.user.id)))[0].role).toBe(
    "admin",
  );
});
it("anonymous and forged cookies cannot list users or read sessions", async () => {
  const auth = createAuth({ ...baseEnv, ...openjiiEnv() }, store.db);
  for (const cookie of ["", "jii-assets.session_token=forged"]) {
    expect(await auth.api.getSession({ headers: new Headers({ cookie }) })).toBeNull();
    const response = await auth.handler(
      new Request(`${appUrl}/api/auth/admin/list-users`, {
        headers: { cookie },
      }),
    );
    expect([401, 403]).toContain(response.status);
  }
});

it.each([false, undefined])(
  "does not bootstrap an admin from email_verified=%s",
  async (verified) => {
    const email =
      verified === false ? "unverified@example.invalid" : "missing-verification@example.invalid";
    profile = {
      sub: email,
      email,
      name: "Unverified researcher",
      orgs: ["institute"],
      registered: true,
      email_verified: verified,
    };
    const { auth, callback, cookie } = await login("institute", email);
    expect(callback.status).toBe(verified === undefined ? 502 : 200);
    const session = await auth.api.getSession({
      headers: new Headers({ cookie }),
    });
    if (verified === undefined) expect(session).toBeNull();
    else expect(session?.user.role).toBe("user");
  },
);

it("keeps openJII membership and bootstrap checks independent when both login methods are enabled, and blocks disabled-provider sessions", async () => {
  profile = {
    sub: "dual-provider-oidc",
    email: "dual-provider@example.invalid",
    name: "OIDC operator",
    orgs: ["institute", JII],
    registered: true,
    email_verified: true,
  };
  const github = {
    AUTH_PROVIDERS: "github,openjii",
    AUTH_GITHUB_CLIENT_ID: "fixture-github-id",
    AUTH_GITHUB_CLIENT_SECRET: "fixture-secret",
    AUTH_GITHUB_ALLOWED_IDS: "90000101",
  };
  const { auth, cookie } = await login("institute", profile.email, github);
  const headers = withRemote(cookie);
  expect((await auth.api.getSession({ headers }))?.user).toMatchObject({
    role: "admin",
    openjiiUserId: profile.sub,
    admittedOrgId: "institute",
  });
  expect((await auth.api.listUsers({ headers, query: {} })).total).toBeGreaterThan(0);
  const otherOrg = createAuth(
    {
      ...baseEnv,
      ...github,
      ...openjiiEnv(),
      OPENJII_REQUIRED_ORG_ID: "different-org",
    },
    store.db,
  );
  expect((await otherOrg.api.getSession({ headers }))?.user.accessStatus).toBe("approved");
  expect((await otherOrg.api.listUsers({ headers, query: {} })).total).toBeGreaterThan(0);
  const githubOnly = createAuth({ ...baseEnv, ...github, AUTH_PROVIDERS: "github" }, store.db);
  expect(await githubOnly.api.getSession({ headers })).toBeNull();
  await expect(githubOnly.api.listUsers({ headers, query: {} })).rejects.toThrow();
});
it("refuses a new openJII identity with an email already owned by a GitHub account", async () => {
  const email = "github-owned@example.invalid";
  await store.db.insert(s.user).values({
    id: "existing-github-owner",
    email,
    name: "GitHub owner",
    emailVerified: true,
    role: "user",
  });
  await store.db.insert(s.account).values({
    id: "existing-github-account",
    userId: "existing-github-owner",
    providerId: "github",
    accountId: "90000101",
  });
  profile = {
    sub: "oidc-collision",
    email,
    name: "Different identity",
    orgs: ["institute"],
    registered: true,
    email_verified: true,
  };
  const result = await login("institute", email);
  expect(result.cookie).toBe("");
  expect(result.callback.status).toBe(409);
  expect(await result.callback.text()).toContain(
    "then choose Connect openJII on your Account page.",
  );
  expect(
    await store.db.select().from(s.account).where(eq(s.account.userId, "existing-github-owner")),
  ).toHaveLength(1);
  expect(
    (await store.db.select().from(s.user).where(eq(s.user.id, "existing-github-owner")))[0],
  ).toMatchObject({ role: "user", openjiiUserId: null, admittedOrgId: null });
});

it("audits automatic expired-ban removal atomically during real OAuth session issuance", async () => {
  const targetProfile = {
    sub: "fixture-expiring-ban",
    email: "expiry@example.invalid",
    name: "Expiry Fixture",
    orgs: ["institute"],
    registered: false,
    email_verified: true,
  };
  profile = targetProfile;
  const targetLogin = await login("institute");
  const target = await targetLogin.auth.api.getSession({
    headers: new Headers({ cookie: targetLogin.cookie }),
  });
  if (!target) throw new Error("Missing expiry fixture account");
  const researcher = {
    ...targetProfile,
    sub: "fixture-researcher",
    email: "researcher@example.invalid",
    name: "Researcher",
    orgs: ["institute", JII],
  };
  profile = researcher;
  const administrator = await login("institute");
  const headers = withRemote(administrator.cookie);
  await administrator.auth.api.banUser({
    headers,
    body: {
      userId: target.user.id,
      banReason: "Temporary ban",
      banExpiresIn: -1,
    },
  });
  profile = targetProfile;
  const restored = await login("institute");
  expect(restored.cookie).not.toBe("");
  const [event] = await store.db
    .select()
    .from(s.events)
    .where(eq(s.events.kind, "user_ban_expired"));
  expect(event).toMatchObject({
    actor: "system:auth",
    payload: {
      userId: target.user.id,
      before: { banned: true, banReason: "Temporary ban" },
      after: { banned: false, banReason: null },
      reason: "Ban expired",
    },
  });
  profile = researcher;
  await administrator.auth.api.banUser({
    headers,
    body: { userId: target.user.id, banExpiresIn: -1 },
  });
  profile = targetProfile;
  await store.inspect`create function fail_expiry_audit() returns trigger language plpgsql as $$ begin if new.kind='user_ban_expired' then raise exception 'audit unavailable'; end if; return new; end $$`;
  await store.inspect`create trigger fail_expiry_audit before insert on events for each row execute function fail_expiry_audit()`;
  try {
    const failed = await login("institute");
    expect(failed.cookie).toBe("");
    const [unchanged] = await store.db.select().from(s.user).where(eq(s.user.id, target.user.id));
    expect(unchanged.banned).toBe(true);
    expect(
      await store.db.select().from(s.events).where(eq(s.events.kind, "user_ban_expired")),
    ).toHaveLength(1);
  } finally {
    await store.inspect`drop trigger fail_expiry_audit on events`;
    await store.inspect`drop function fail_expiry_audit()`;
  }
});

it("keeps a failed provider check out of application logs", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const saved = profile;
  try {
    profile = {
      ...profile,
      sub: "private-token",
      email: "private-session-answer",
      name: "private-cookie",
    };
    const result = await login();
    expect(result.cookie).toBe("");
    expect(log.mock.calls.length).toBeGreaterThan(0);
    expect(
      log.mock.calls.every(
        (args) =>
          args.length === 1 &&
          ["openjii_check_unavailable", "Authentication failure"].includes(args[0]),
      ),
    ).toBe(true);
  } finally {
    profile = saved;
    log.mockRestore();
  }
});

let identitySequence = 0;
async function freshLogin(admin = false) {
  const id = `session-proof-${++identitySequence}`;
  profile = {
    sub: id,
    email: `${id}@example.invalid`,
    name: id,
    orgs: ["institute"],
    registered: true,
    email_verified: true,
  };
  return login("institute", admin ? profile.email : "");
}
async function ageSession(cookie: string, minutes: number) {
  const token = decodeURIComponent(cookie.split("=").slice(1).join("=")).split(".")[0];
  await store.db
    .update(s.session)
    .set({ openjiiCheckedAt: new Date(Date.now() - minutes * 60000) })
    .where(eq(s.session.token, token));
}
it("keeps the original return path and refuses a second missing session without a redirect loop", async () => {
  const auth = createAuth({ ...baseEnv, ...openjiiEnv() }, store.db);
  const exchange = (redirect: string, returning = false, origin = appUrl) =>
    auth.handler(
      new Request(`${appUrl}/api/auth/sign-in/openjii`, {
        method: "POST",
        headers: { Origin: origin, "Content-Type": "application/json" },
        body: JSON.stringify({ redirect, returning }),
      }),
    );
  const first = await exchange("/requests?tab=mine");
  const url = new URL((await first.json()).url);
  expect(url.origin).toBe("http://localhost:3000");
  const callback = new URL(url.searchParams.get("callbackUrl") ?? "");
  expect(callback.origin + callback.pathname).toBe(`${appUrl}/login/openjii`);
  expect(callback.searchParams.get("redirect")).toBe("/requests?tab=mine");
  expect((await exchange("/requests", true)).status).toBe(401);
  for (const redirect of [
    "//evil.invalid/path",
    "https://evil.invalid",
    "/\\evil.invalid",
    "/\t/evil.invalid",
    "/assets?name=two words",
    "/assets#\u007f",
  ]) {
    const answer = await (await exchange(redirect)).json();
    expect(
      new URL(new URL(answer.url).searchParams.get("callbackUrl") ?? "").searchParams.get(
        "redirect",
      ),
    ).toBe("/");
  }
  const encoded = await (await exchange("/%09/x")).json();
  const encodedCallback = new URL(new URL(encoded.url).searchParams.get("callbackUrl") ?? "");
  expect(encodedCallback.searchParams.get("redirect")).toBe("/%09/x");
  expect(new URL(encodedCallback.searchParams.get("redirect") ?? "", appUrl).origin).toBe(appUrl);
  expect((await exchange("/", false, "https://sibling.openjii.org")).status).toBe(403);
});
it("rechecks only after five minutes, then ends local sessions for a missing, revoked or different identity", async () => {
  for (const invalid of ["missing", "revoked", "different"] as const) {
    const { auth, cookie } = await freshLogin();
    await ageSession(cookie, 4.9);
    expect(await auth.api.getSession({ headers: new Headers({ cookie }) })).not.toBeNull();
    await ageSession(cookie, 5.01);
    const remote =
      invalid === "missing"
        ? ""
        : invalid === "revoked"
          ? "better-auth.dev.session_token=revoked"
          : remoteCookie;
    if (invalid === "different") profile = { ...profile, sub: "different-person" };
    const response = await auth.handler(
      new Request(`${appUrl}/api/auth/get-session`, {
        headers: { cookie: `${cookie}; ${remote}` },
      }),
    );
    expect(await response.json()).toBeNull();
    expect(
      response.headers
        .getSetCookie()
        .some((value) => value.startsWith("jii-assets.openjii-ended=1")),
    ).toBe(true);
    expect(
      await auth.api.getSession({
        headers: new Headers({ cookie: `${cookie}; ${remoteCookie}` }),
      }),
    ).toBeNull();
  }
});
it("uses a persisted successful check across concurrent requests and does not recheck organization membership", async () => {
  const { auth, cookie } = await freshLogin();
  await ageSession(cookie, 6);
  profile = { ...profile, orgs: [] };
  const before = sessionChecks;
  const results = await Promise.all(
    Array.from({ length: 8 }, () =>
      auth.api.getSession({
        headers: new Headers({ cookie: `${cookie}; ${remoteCookie}` }),
      }),
    ),
  );
  expect(results.every(Boolean)).toBe(true);
  expect(sessionChecks - before).toBe(1);
  expect(results[0]?.user.accessStatus).toBe("approved");
});
it("permits an outage only until sixty minutes after the last good check and never extends that timestamp", async () => {
  const { auth, cookie } = await freshLogin();
  upstreamUnavailable = true;
  try {
    await ageSession(cookie, 59.5);
    for (let i = 0; i < 2; i++)
      expect(
        await auth.api.getSession({
          headers: new Headers({ cookie: `${cookie}; ${remoteCookie}` }),
        }),
      ).not.toBeNull();
    await ageSession(cookie, 60.01);
    expect(
      await auth.api.getSession({
        headers: new Headers({ cookie: `${cookie}; ${remoteCookie}` }),
      }),
    ).toBeNull();
  } finally {
    upstreamUnavailable = false;
  }
});
it("enforces rechecks on native authenticated endpoints before they can read or change data", async () => {
  const { auth, cookie } = await freshLogin(true);
  await ageSession(cookie, 6);
  const response = await auth.handler(
    new Request(`${appUrl}/api/auth/admin/list-users`, { headers: { cookie } }),
  );
  expect([401, 403]).toContain(response.status);
  expect(
    await auth.api.getSession({
      headers: new Headers({ cookie: `${cookie}; ${remoteCookie}` }),
    }),
  ).toBeNull();
});
it("signs out only of Equipment and does not persist the remote cookie or session answer", async () => {
  const { auth, cookie } = await freshLogin();
  const response = await auth.handler(
    new Request(`${appUrl}/api/auth/sign-out`, {
      method: "POST",
      headers: { Origin: appUrl, cookie: `${cookie}; ${remoteCookie}` },
    }),
  );
  expect(response.status).toBe(200);
  expect(response.headers.getSetCookie().every((value) => !value.includes("better-auth.dev"))).toBe(
    true,
  );
  const dump = JSON.stringify({
    users: await store.db.select().from(s.user),
    accounts: await store.db.select().from(s.account),
    sessions: await store.db.select().from(s.session),
  });
  expect(dump).not.toContain("fixture-remote-cookie");
  expect(dump).not.toContain("never-store-remote-token");
});

it("consumes a signed return nonce and does not treat a bookmark or Back navigation as a new sign-in", async () => {
  const { auth } = await freshLogin();
  const request = (body: object, cookie = "") =>
    auth.handler(
      new Request(`${appUrl}/api/auth/sign-in/openjii`, {
        method: "POST",
        headers: { Origin: appUrl, "Content-Type": "application/json", cookie },
        body: JSON.stringify(body),
      }),
    );
  const first = await request({ redirect: "/requests" });
  const callback = new URL(new URL((await first.json()).url).searchParams.get("callbackUrl") ?? "");
  const state = callback.searchParams.get("state") ?? "";
  const nonce = first.headers
    .getSetCookie()
    .filter((value) => value.startsWith("jii-assets.openjii-return="))
    .map((value) => value.split(";")[0])
    .join("; ");
  expect(nonce).not.toBe("");
  const ready = (cookie: string, stateValue = state) =>
    auth.api.openjiiReturnReady({
      headers: new Headers({ cookie }),
      query: { state: stateValue, redirect: "/requests" },
    });
  expect((await ready("")).ready).toBe(false);
  expect((await ready(nonce, "forged")).ready).toBe(false);
  expect((await ready(nonce)).ready).toBe(true);
  const forged = await request(
    { redirect: "/requests", returning: true, state: "forged" },
    `${nonce}; ${remoteCookie}`,
  );
  expect(forged.status).toBe(401);
  const returned = await request(
    { redirect: "/requests", returning: true, state },
    `${nonce}; ${remoteCookie}`,
  );
  expect(returned.status).toBe(200);
  expect(await returned.json()).toEqual({ url: "/requests" });
  expect(
    returned.headers
      .getSetCookie()
      .some(
        (value) => value.startsWith("jii-assets.openjii-return=;") && value.includes("Max-Age=0"),
      ),
  ).toBe(true);
  expect(
    (await request({ redirect: "/requests", returning: true, state }, remoteCookie)).status,
  ).toBe(401);
  const signout = await auth.handler(
    new Request(`${appUrl}/api/auth/sign-out`, {
      method: "POST",
      headers: { Origin: appUrl, cookie: nonce },
    }),
  );
  expect(
    signout.headers
      .getSetCookie()
      .some(
        (value) => value.startsWith("jii-assets.openjii-return=;") && value.includes("Max-Age=0"),
      ),
  ).toBe(true);
});
it("handles a returning identity's email collision without changing either account", async () => {
  const { auth, cookie } = await freshLogin();
  const previous = profile.email;
  profile = { ...profile, email: "github-owned@example.invalid" };
  const response = await auth.handler(
    new Request(`${appUrl}/api/auth/sign-in/openjii`, {
      method: "POST",
      headers: {
        Origin: appUrl,
        "Content-Type": "application/json",
        cookie: remoteCookie,
      },
      body: "{}",
    }),
  );
  expect(response.status).toBe(409);
  expect(await response.text()).toContain("A Lab administrator must resolve the email conflict");
  expect((await auth.api.getSession({ headers: new Headers({ cookie }) }))?.user.email).toBe(
    previous,
  );
});
it("keeps sessions inside the grace period when the upstream edge returns 403", async () => {
  const { auth, cookie } = await freshLogin();
  await ageSession(cookie, 6);
  upstreamUnavailable = true;
  upstreamStatus = 403;
  try {
    expect(
      await auth.api.getSession({
        headers: new Headers({ cookie: `${cookie}; ${remoteCookie}` }),
      }),
    ).not.toBeNull();
  } finally {
    upstreamUnavailable = false;
    upstreamStatus = 503;
  }
});

it.each(["member", "admin", "owner"])(
  "promotes a listed openJII email to administrator only with live JII %s membership",
  async (role) => {
    jiiRole = role;
    const email = `bootstrap-${role}@example.invalid`;
    profile = {
      sub: `bootstrap-${role}`,
      email,
      name: "Bootstrap",
      orgs: [JII],
      registered: true,
      email_verified: true,
    };
    try {
      const { auth, cookie } = await login("", email);
      expect((await auth.api.getSession({ headers: new Headers({ cookie }) }))?.user).toMatchObject(
        { role: "admin", accessStatus: "approved" },
      );
    } finally {
      jiiRole = "member";
    }
  },
);
it("creates a listed openJII email that is not a JII member as an approved user, never an administrator", async () => {
  const email = "bootstrap-outsider@example.invalid";
  profile = {
    sub: "bootstrap-outsider",
    email,
    name: "Outsider",
    orgs: ["institute"],
    registered: true,
    email_verified: true,
  };
  const { auth, cookie } = await login("", email);
  expect((await auth.api.getSession({ headers: new Headers({ cookie }) }))?.user).toMatchObject({
    role: "user",
    accessStatus: "approved",
  });
  // Later membership never promotes a saved account.
  profile = { ...profile, orgs: [JII] };
  const again = await login("", email);
  expect(
    (
      await again.auth.api.getSession({
        headers: new Headers({ cookie: again.cookie }),
      })
    )?.user.role,
  ).toBe("user");
});
it("refuses to create a listed openJII account while JII membership cannot be checked", async () => {
  const email = "bootstrap-outage@example.invalid";
  profile = {
    sub: "bootstrap-outage",
    email,
    name: "Outage",
    orgs: [JII],
    registered: true,
    email_verified: true,
  };
  roleUnavailable = true;
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    const { callback, cookie } = await login("", email);
    expect(callback.status).toBe(502);
    expect(cookie).toBe("");
  } finally {
    roleUnavailable = false;
    log.mockRestore();
  }
  expect(await store.db.select().from(s.user).where(eq(s.user.email, email))).toHaveLength(0);
});
it("observes membership in the five-minute recheck for administrators without ending the session", async () => {
  const email = "recheck-admin@example.invalid";
  profile = {
    sub: "recheck-admin",
    email,
    name: "Recheck",
    orgs: [JII],
    registered: true,
    email_verified: true,
  };
  const { auth, cookie } = await login("", email);
  const headers = withRemote(cookie);
  const session = await auth.api.getSession({ headers });
  if (!session) throw new Error("Missing recheck session");
  expect(session.user.role).toBe("admin");
  expect((await auth.api.listUsers({ headers, query: {} })).total).toBeGreaterThan(0);
  takeObservedAdministrationRefusals();
  profile = { ...profile, orgs: [] };
  await store.db
    .update(s.session)
    .set({ openjiiCheckedAt: new Date(Date.now() - 6 * 60 * 1000) })
    .where(eq(s.session.id, session.session.id));
  expect((await auth.api.getSession({ headers }))?.user).toMatchObject({
    role: "admin",
    accessStatus: "approved",
  });
  expect(takeObservedAdministrationRefusals()).toBe(1);
  const [rechecked] = await store.db
    .select()
    .from(s.session)
    .where(eq(s.session.id, session.session.id));
  expect(Date.now() - (rechecked.openjiiCheckedAt?.getTime() ?? 0)).toBeLessThan(60 * 1000);
  await expect(auth.api.listUsers({ headers, query: {} })).rejects.toThrow(
    "current JII organization membership",
  );
  profile = { ...profile, orgs: [JII] };
  expect((await auth.api.listUsers({ headers, query: {} })).total).toBeGreaterThan(0);
});

it("reuses an existing openJII account with a case-sensitive 1.6.23 subject", async () => {
  profile = {
    sub: "Existing-OpenJII-0007",
    email: "existing-openjii@example.invalid",
    name: "Returning member",
    email_verified: true,
    orgs: ["institute"],
    registered: true,
  };
  const userId = "existing-openjii-user";
  const account = {
    id: "existing-openjii-account",
    providerId: "openjii",
    accountId: profile.sub,
    userId,
  };
  await store.db.insert(s.user).values({
    id: userId,
    name: profile.name,
    email: profile.email,
    emailVerified: true,
    openjiiUserId: profile.sub,
    admittedOrgId: "institute",
    registered: true,
    accessStatus: "approved",
  });
  await store.db.insert(s.account).values(account);
  const before = await store.db.$count(s.account);
  const { auth, cookie } = await login("institute");
  const current = await auth.api.getSession({ headers: new Headers({ cookie }) });
  expect(current?.user).toMatchObject({ id: userId, accessStatus: "approved" });
  expect(await store.db.$count(s.account)).toBe(before);
  expect(await store.db.select().from(s.account).where(eq(s.account.userId, userId))).toMatchObject(
    [account],
  );
});

it("keeps claims server-owned and sessions host-only on the production origin", async ({
  onTestFinished,
}) => {
  profile = {
    sub: "https-openjii",
    email: "https-openjii@example.invalid",
    name: "HTTPS fixture",
    email_verified: true,
    orgs: [],
    registered: true,
  };
  const origin = hostedFixture.BETTER_AUTH_URL;
  const cookie = hostedFixture.OPENJII_SESSION_COOKIE + "=fixture-remote-cookie";
  const localFetch = globalThis.fetch;
  const upstream = vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
    const prefix = hostedFixture.OPENJII_AUTH_URL;
    if (
      typeof input !== "string" ||
      !input.startsWith(prefix + "/") ||
      new Headers(init?.headers).get("cookie") !== cookie
    )
      throw new Error("Unexpected hosted session request");
    return localFetch(issuer + input.slice(prefix.length), {
      ...init,
      headers: { Cookie: remoteCookie },
      redirect: "error",
    });
  });
  onTestFinished(() => {
    upstream.mockRestore();
  });
  const auth = createAuth(
    {
      ...baseEnv,
      ...hostedFixture,
      NODE_ENV: "production",
      AUTH_PROVIDERS: "openjii",
    },
    store.db,
  );
  expect(auth.options.account?.accountLinking?.enabled).toBe(false);
  expect(auth.options.emailAndPassword?.enabled).toBe(false);
  for (const field of Object.values({
    ...auth.options.user?.additionalFields,
    ...auth.options.session?.additionalFields,
  }))
    expect(field.input).toBe(false);
  expect(auth.options.plugins?.at(-1)?.id).toBe("tanstack-start-cookies");
  const response = await auth.handler(
    new Request(`${origin}/api/auth/sign-in/openjii`, {
      method: "POST",
      headers: { Origin: origin, "Content-Type": "application/json", cookie },
      body: JSON.stringify({ redirect: "/" }),
    }),
  );
  expect(response.status).toBe(200);
  const attributes = response.headers
    .getSetCookie()
    .find((value) => value.startsWith("__Secure-jii-assets.session_token="))
    ?.split(/;\s*/)
    .slice(1);
  expect(attributes).toEqual(
    expect.arrayContaining(["HttpOnly", "Secure", "SameSite=Lax", "Path=/"]),
  );
  expect(attributes?.some((part) => /^domain=/i.test(part))).toBe(false);
});

it.each([
  [JII, testing],
  [testing, JII],
])(
  "uses only the configured admin organization %s for bootstrap and live checks",
  async (adminOrg, otherOrg) => {
    const settings = { OPENJII_ADMIN_ORG_ID: adminOrg };
    profile = {
      sub: `outsider-${adminOrg}`,
      email: `outsider-${adminOrg}@example.invalid`,
      name: "Other organization",
      orgs: [otherOrg],
      registered: true,
      email_verified: true,
    };
    const outsider = await login(otherOrg, profile.email, settings);
    expect(
      (await outsider.auth.api.getSession({ headers: withRemote(outsider.cookie) }))?.user,
    ).toMatchObject({ role: "user", accessStatus: "approved", admittedOrgId: otherOrg });
    profile = {
      ...profile,
      sub: `member-${adminOrg}`,
      email: `member-${adminOrg}@example.invalid`,
      orgs: [adminOrg],
    };
    const { auth, cookie } = await login(otherOrg, profile.email, settings);
    const headers = withRemote(cookie);
    expect((await auth.api.getSession({ headers }))?.user.role).toBe("admin");
    expect((await auth.api.listUsers({ headers, query: {} })).total).toBeGreaterThan(0);
    profile = { ...profile, orgs: [otherOrg] };
    await expect(auth.api.listUsers({ headers, query: {} })).rejects.toThrow(
      "current JII organization membership",
    );
  },
);
