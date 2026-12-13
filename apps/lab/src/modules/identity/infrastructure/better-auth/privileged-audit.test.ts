import { makeSignature } from "better-auth/crypto";
import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it, vi } from "vitest";

import type * as ClientModule from "../../../../db/client.server.ts";
import * as s from "../../../../db/schema.ts";
import { testDatabase } from "../../../../testing/database.ts";
import { connectOpenjii, startOpenjiiMembership } from "../../../../testing/openjii-membership.ts";
import { runApprovedErasure } from "../../../privacy/application/services/privacy-owner.server.ts";
import { decidePrivacyRequest } from "../../../privacy/application/use-cases/decide-privacy-request/decide-privacy-request.server.ts";
import { submitPrivacyRequest } from "../../../privacy/application/use-cases/submit-privacy-request/submit-privacy-request.server.ts";
import { TERMS_VERSION } from "../../core/models/terms-version.ts";
import { takeObservedAdministrationRefusals } from "./admin-membership.server.ts";
import type * as AuthModule from "./auth.server.ts";
import { createAuth } from "./auth.server.ts";

const runtime = vi.hoisted(() => ({
  cookie: "",
  auth: vi.fn(),
  database: vi.fn(),
}));
vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => {
    let schema: { parse: (v: unknown) => unknown } | undefined;
    const builder = {
      validator: (v: typeof schema) => {
        schema = v;
        return builder;
      },
      handler:
        (handler: (context: { data: unknown }) => unknown) =>
        async (options?: { data?: unknown }) =>
          handler({ data: schema ? schema.parse(options?.data) : undefined }),
    };
    return builder;
  },
}));
vi.mock("@tanstack/react-start/server", () => ({
  getRequestHeaders: () => new Headers({ cookie: runtime.cookie }),
  setResponseHeader: vi.fn(),
}));
vi.mock("./auth.server.ts", async (original) => ({
  ...(await original<typeof AuthModule>()),
  auth: runtime.auth,
}));
vi.mock("../../../../db/client.server.ts", async (original) => ({
  ...(await original<typeof ClientModule>()),
  database: runtime.database,
}));

import { manageUser } from "../../presentation/users.functions.ts";

let store: Awaited<ReturnType<typeof testDatabase>>;
let auth: ReturnType<typeof createAuth>;
let openjii: Awaited<ReturnType<typeof startOpenjiiMembership>>;
const origin = "http://localhost:3126";
const env: Record<string, string> = {
  BETTER_AUTH_SECRET: "privileged-audit-fixture-secret-1234567890",
  BETTER_AUTH_URL: origin,
  AUTH_PROVIDERS: "github,openjii",
  AUTH_GITHUB_CLIENT_ID: "fixture",
  AUTH_GITHUB_CLIENT_SECRET: "fixture",
};
let adminId: string;
let headers: Headers;
const githubAccounts = new Map<string, string>();
const upstream = new Map<
  string,
  ReturnType<Awaited<ReturnType<typeof startOpenjiiMembership>>["session"]>
>();
// Administrators sign in with GitHub, connect openJII and send its session cookie.
async function user(role = "user", accessStatus = "approved") {
  const id = randomUUID();
  await store.db.insert(s.user).values({
    id,
    role,
    accessStatus,
    name: `Person ${id}`,
    email: `${id}@example.invalid`,
    emailVerified: true,
  });
  const githubAccountId = randomUUID();
  await store.db.insert(s.account).values({
    id: githubAccountId,
    userId: id,
    providerId: "github",
    accountId: randomUUID(),
  });
  githubAccounts.set(id, githubAccountId);
  if (role === "admin") {
    const { subject } = await connectOpenjii(store.db, id, githubAccountId);
    upstream.set(id, openjii.session(subject));
  }
  await store.db.insert(s.termsAcceptances).values({ userId: id, version: TERMS_VERSION });
  return id;
}
async function signIn(userId: string, withOpenjii = true) {
  const ctx = await auth.$context;
  const session = await ctx.internalAdapter.createSession(userId, false, {
    authAccountId: githubAccounts.get(userId),
  });
  if (!session) throw new Error("Missing fixture session");
  const remote = withOpenjii ? upstream.get(userId)?.cookie : undefined;
  const cookie = [
    `jii-assets.session_token=${encodeURIComponent(`${session.token}.${await makeSignature(session.token, env.BETTER_AUTH_SECRET)}`)}`,
    ...(remote ? [remote] : []),
  ].join("; ");
  return { session, cookie, headers: new Headers({ cookie }) };
}
async function events() {
  return store.db.select().from(s.events);
}
async function http(path: string, body: unknown, requestHeaders = headers) {
  return auth.handler(
    new Request(`${origin}/api/auth${path}`, {
      method: "POST",
      headers: {
        ...Object.fromEntries(requestHeaders),
        origin,
        "content-type": "application/json",
      },
      body: JSON.stringify(body),
    }),
  );
}
beforeAll(async () => {
  store = await testDatabase(5, true);
  openjii = await startOpenjiiMembership();
  Object.assign(env, openjii.environment);
  auth = createAuth(env, store.db);
  runtime.auth.mockReturnValue(auth);
  runtime.database.mockReturnValue(store);
  for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
  adminId = await user("admin");
  const signedIn = await signIn(adminId);
  headers = signedIn.headers;
  runtime.cookie = signedIn.cookie;
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await openjii?.close();
  await store?.dispose();
});

for (const transport of ["app", "direct", "http"] as const) {
  it(`audits role, ban and unban exactly once through ${transport}`, async () => {
    const target = await user();
    const firstSession = await signIn(target);
    const start = (await events()).length;
    for (const action of ["setRole", "banUser", "unbanUser"] as const) {
      const body = {
        userId: target,
        role: "admin" as const,
        banReason: "Incident fixture reason",
      };
      if (transport === "app") {
        if (action === "setRole")
          await manageUser({ data: { action, userId: target, role: "admin" } });
        else if (action === "banUser")
          await manageUser({
            data: { action, userId: target, banReason: body.banReason },
          });
        else await manageUser({ data: { action, userId: target } });
      } else if (transport === "direct") {
        if (action === "setRole") await auth.api.setRole({ headers, body });
        else if (action === "banUser") await auth.api.banUser({ headers, body });
        else await auth.api.unbanUser({ headers, body });
      } else
        expect(
          (
            await http(
              `/admin/${action === "setRole" ? "set-role" : action === "banUser" ? "ban-user" : "unban-user"}`,
              body,
            )
          ).status,
        ).toBe(200);
      if (action === "setRole") await signIn(target);
    }
    const written = (await events()).slice(start).sort((a, b) => a.ts.getTime() - b.ts.getTime());
    expect(written).toHaveLength(3);
    expect(written.map((e) => e.kind)).toEqual(["user_role_set", "user_banned", "user_unbanned"]);
    for (const event of written) {
      expect(event.actor).toBe(adminId);
      expect(event.payload.userId).toBe(target);
      expect(event.ts).toBeInstanceOf(Date);
      expect(JSON.stringify(event)).not.toContain(firstSession.session.token);
    }
    expect(written[0].payload).toMatchObject({
      before: { role: "user", sessionIds: [firstSession.session.id] },
      after: { role: "admin", sessionIds: [] },
    });
    expect(written[1].payload).toMatchObject({
      reason: "Incident fixture reason",
      before: { banned: false },
      after: {
        banned: true,
        banReason: "Incident fixture reason",
        sessionIds: [],
      },
    });
    expect(written[2].payload).toMatchObject({
      before: { banned: true },
      after: { banned: false, banReason: null, banExpires: null },
    });
  });
}
for (const transport of ["direct", "http"] as const) {
  it(`audits native update-user and both session revocations through ${transport}`, async () => {
    const target = await user();
    const start = (await events()).length;
    const first = await signIn(target);
    if (transport === "direct")
      await auth.api.revokeUserSession({
        headers,
        body: { sessionToken: first.session.token },
      });
    else
      expect(
        (
          await http("/admin/revoke-user-session", {
            sessionToken: first.session.token,
          })
        ).status,
      ).toBe(200);
    await signIn(target);
    await signIn(target);
    if (transport === "direct")
      await auth.api.revokeUserSessions({ headers, body: { userId: target } });
    else expect((await http("/admin/revoke-user-sessions", { userId: target })).status).toBe(200);
    await signIn(target);
    const data = {
      role: "admin",
      banned: true,
      banReason: "Native update reason",
    };
    if (transport === "direct")
      await auth.api.adminUpdateUser({
        headers,
        body: { userId: target, data },
      });
    else expect((await http("/admin/update-user", { userId: target, data })).status).toBe(200);
    const written = (await events()).slice(start);
    expect(written).toHaveLength(3);
    expect(written.map((e) => e.kind).sort()).toEqual([
      "user_session_revoked",
      "user_sessions_revoked",
      "user_updated",
    ]);
    expect(written.find((e) => e.kind === "user_session_revoked")?.payload).toMatchObject({
      before: { sessionIds: [first.session.id] },
      after: { sessionIds: [] },
    });
    expect(written.find((e) => e.kind === "user_updated")?.payload).toMatchObject({
      reason: data.banReason,
      before: { role: "user", banned: false },
      after: { role: "admin", banned: true, sessionIds: [] },
    });
    expect(JSON.stringify(written)).not.toContain(first.session.token);
  });
}
for (const path of [
  "create-user",
  "set-user-password",
  "impersonate-user",
  "stop-impersonating",
  "remove-user",
]) {
  it(`refuses native admin/${path} without any mutation or audit success`, async () => {
    const target = await user();
    const start = await events();
    const before = await store.db.select().from(s.user);
    const response = await http(`/admin/${path}`, {
      userId: target,
      email: "new@example.invalid",
      name: "New",
      password: "fixture-password-123",
      newPassword: "fixture-password-123",
    });
    expect(response.status).toBe(403);
    expect(await events()).toEqual(start);
    expect(await store.db.select().from(s.user)).toEqual(before);
  });
}
for (const key of [
  "id",
  "email",
  "emailVerified",
  "openjiiUserId",
  "admittedOrgId",
  "registered",
  "accessStatus",
  "accessBackfillPending",
  "createdAt",
]) {
  it(`refuses native update-user ${key} without a success event`, async () => {
    const target = await user();
    const start = await events();
    const before = await store.db.select().from(s.user).where(eq(s.user.id, target));
    const response = await http("/admin/update-user", {
      userId: target,
      data: {
        [key]:
          key === "emailVerified" || key === "registered" || key === "accessBackfillPending"
            ? true
            : "forged",
      },
    });
    expect(response.ok).toBe(false);
    expect(await store.db.select().from(s.user).where(eq(s.user.id, target))).toEqual(before);
    expect(await events()).toEqual(start);
  });
}
it("rolls role, ban, session revocation and native update back when the audit insert fails", async () => {
  const target = await user();
  await signIn(target);
  const before = await store.db.select().from(s.user).where(eq(s.user.id, target));
  const sessions = await store.db.select().from(s.session).where(eq(s.session.userId, target));
  const start = await events();
  await store.inspect`create function fail_privileged_audit() returns trigger language plpgsql as $$ begin if new.kind like 'user_%' then raise exception 'audit unavailable'; end if; return new; end $$`;
  await store.inspect`create trigger fail_privileged_audit before insert on events for each row execute function fail_privileged_audit()`;
  try {
    for (const [path, body] of [
      ["set-role", { userId: target, role: "admin" }],
      ["ban-user", { userId: target, banReason: "rollback reason" }],
      ["unban-user", { userId: target }],
      ["update-user", { userId: target, data: { role: "admin", banned: true } }],
      ["revoke-user-session", { sessionToken: sessions[0].token }],
      ["revoke-user-sessions", { userId: target }],
    ] as const) {
      expect((await http(`/admin/${path}`, body)).ok).toBe(false);
      expect(await store.db.select().from(s.user).where(eq(s.user.id, target))).toEqual(before);
      expect(await store.db.select().from(s.session).where(eq(s.session.userId, target))).toEqual(
        sessions,
      );
      expect(await events()).toEqual(start);
    }
  } finally {
    await store.inspect`drop trigger fail_privileged_audit on events`;
    await store.inspect`drop function fail_privileged_audit()`;
  }
});
it("does not audit unauthorized, missing or invalid native changes", async () => {
  const ordinary = await user();
  const signedIn = await signIn(ordinary);
  const start = await events();
  expect(
    (await http("/admin/set-role", { userId: adminId, role: "user" }, signedIn.headers)).ok,
  ).toBe(false);
  expect((await http("/admin/set-role", { userId: "missing", role: "admin" })).ok).toBe(false);
  expect((await http("/admin/ban-user", { userId: adminId })).ok).toBe(false);
  expect((await http("/admin/update-user", { userId: ordinary, data: {} })).ok).toBe(false);
  expect(
    (
      await http("/admin/revoke-user-session", {
        sessionToken: "missing-token",
      })
    ).ok,
  ).toBe(false);
  expect(await events()).toEqual(start);
});
it("pseudonymises actor and subject events through the owner erasure process", async () => {
  const subject = await user("admin");
  const signedIn = await signIn(subject);
  const target = await user();
  await auth.api.banUser({
    headers: signedIn.headers,
    body: { userId: target, banReason: `Private reason from ${subject}` },
  });
  await auth.api.setRole({ headers, body: { userId: subject, role: "user" } });
  const written = (await events()).filter(
    (e) => e.actor === subject || e.payload.userId === subject,
  );
  expect(written).toHaveLength(2);
  const request = await submitPrivacyRequest(store.db, subject, {
    kind: "erasure",
  });
  await decidePrivacyRequest(
    store.db,
    { id: adminId, role: "admin" },
    {
      id: request.id,
      decision: "approveErasure",
      reason: "Reviewed all personal data and retention",
      reviewed: true,
    },
  );
  const result = await runApprovedErasure(
    drizzle(store.inspect, { schema: s }),
    request.id,
    adminId,
    true,
  );
  for (const original of written) {
    const [redacted] = await store.db.select().from(s.events).where(eq(s.events.id, original.id));
    expect(redacted.kind).toBe(original.kind);
    expect(redacted.ts).toEqual(original.ts);
    expect(redacted.payload.privacyRedacted).toBe(true);
    expect(JSON.stringify(redacted)).not.toContain(subject);
    if (original.actor === subject) expect(redacted.actor).toBe(result.tombstone);
  }
  await expect(
    store.client`update events set actor='tampered' where id=${written[0].id}`,
  ).rejects.toMatchObject({ code: "42501" });
});

for (const invalidation of [
  "role",
  "ban",
  "membership",
  "session",
  "closure",
  "terms",
  "provider",
  "openjii",
] as const) {
  it(`rejects a queued native change after actor ${invalidation} changes`, async () => {
    const actor = await user("admin");
    const signedIn = await signIn(actor);
    const target = await user();
    const start = await events();
    let request: Promise<Response> | undefined;
    await store.inspect.begin(async (owner) => {
      await owner`select pg_advisory_xact_lock(742013)`;
      request = http("/admin/set-role", { userId: target, role: "admin" }, signedIn.headers);
      await expect
        .poll(async () => {
          const [row] =
            await store.client`select count(*)::int as waiting from pg_stat_activity where datname=current_database() and wait_event='advisory'`;
          return row.waiting;
        })
        .toBe(1);
      switch (invalidation) {
        case "role":
          await owner`update "user" set role='user' where id=${actor}`;
          break;
        case "ban":
          await owner`update "user" set banned=true where id=${actor}`;
          break;
        case "membership":
          await owner`update "user" set access_status='revoked' where id=${actor}`;
          break;
        case "session":
          await owner`delete from session where user_id=${actor}`;
          break;
        case "closure":
          await owner`insert into account_closures(user_id) values (${actor})`;
          break;
        case "terms":
          await owner`delete from terms_acceptances where user_id=${actor}`;
          break;
        case "provider":
          await owner`delete from account where user_id=${actor}`;
          break;
        case "openjii":
          await owner`delete from account where user_id=${actor} and provider_id='openjii'`;
          break;
      }
    });
    if (!request) throw new Error("Native request was not started");
    expect((await request).ok).toBe(false);
    expect(await events()).toEqual(start);
    const [unchanged] = await store.db.select().from(s.user).where(eq(s.user.id, target));
    expect(unchanged.role).toBe("user");
  });
}

it("rejects a missing revocation token even when an unsupported subject is supplied", async () => {
  const target = await user();
  await signIn(target);
  const sessions = await store.db.select().from(s.session).where(eq(s.session.userId, target));
  const start = await events();
  // An array containing a real identifier must never be coerced to its string key.
  for (const response of [
    await http("/admin/revoke-user-session", { sessionToken: [sessions[0].token] }),
    await http("/admin/revoke-user-sessions", { userId: [target] }),
  ]) {
    expect([400, 404]).toContain(response.status);
  }
  const body = { sessionToken: "missing-token", userId: target };
  expect((await http("/admin/revoke-user-session", body)).status).toBe(404);
  await expect(auth.api.revokeUserSession({ headers, body })).rejects.toThrow(
    "Account or session not found",
  );
  expect(await store.db.select().from(s.session).where(eq(s.session.userId, target))).toEqual(
    sessions,
  );
  expect(await events()).toEqual(start);
});

for (const role of ["member", "admin", "owner"] as const)
  it(`permits native administration for a JII ${role}`, async () => {
    const actor = await user("admin");
    upstream.get(actor)?.setRole(role);
    const signedIn = await signIn(actor);
    const target = await user();
    expect(
      (await http("/admin/set-role", { userId: target, role: "admin" }, signedIn.headers)).status,
    ).toBe(200);
    expect(
      (await auth.api.listUsers({ headers: signedIn.headers, query: {} })).total,
    ).toBeGreaterThan(0);
  });

for (const refusal of [
  "nonmember",
  "no openJII session",
  "ended openJII session",
  "another openJII identity",
  "outage",
  "unconnected",
] as const)
  it(`refuses native administration for a saved admin with ${refusal} and keeps role and approval`, async () => {
    const actor = await user("admin");
    const remote = upstream.get(actor);
    let signedIn = await signIn(actor);
    if (refusal === "nonmember") remote?.setRole(null);
    if (refusal === "no openJII session") signedIn = await signIn(actor, false);
    if (refusal === "ended openJII session") remote?.end();
    if (refusal === "another openJII identity") {
      const other = openjii.session("someone-else");
      const cookie = signedIn.cookie.replace(
        /better-auth\.membership\.session_token=[^;]+/,
        other.cookie,
      );
      signedIn = { ...signedIn, cookie, headers: new Headers({ cookie }) };
    }
    if (refusal === "unconnected")
      await store.db
        .delete(s.account)
        .where(and(eq(s.account.userId, actor), eq(s.account.providerId, "openjii")));
    const target = await user();
    const start = await events();
    openjii.state.unavailable = refusal === "outage";
    try {
      for (const [path, body] of [
        ["set-role", { userId: target, role: "admin" }],
        ["ban-user", { userId: target, banReason: "refused" }],
        ["revoke-user-sessions", { userId: target }],
      ] as const) {
        const response = await http(`/admin/${path}`, body, signedIn.headers);
        expect(response.status).toBe(403);
        expect(JSON.stringify(await response.json())).toMatch(
          refusal === "outage" ? /administration is paused/ : /Administration requires/,
        );
      }
      const read = await auth.handler(
        new Request(`${origin}/api/auth/admin/list-users`, {
          headers: signedIn.headers,
        }),
      );
      expect(read.status).toBe(403);
      await expect(auth.api.listUsers({ headers: signedIn.headers, query: {} })).rejects.toThrow(
        /dministration/,
      );
      // Ordinary use and the saved decision stay.
      expect((await auth.api.getSession({ headers: signedIn.headers }))?.user).toMatchObject({
        role: "admin",
        accessStatus: "approved",
      });
    } finally {
      openjii.state.unavailable = false;
    }
    expect(await events()).toEqual(start);
    const [unchanged] = await store.db.select().from(s.user).where(eq(s.user.id, target));
    expect(unchanged.role).toBe("user");
  });

it("recovers administration when a removed member rejoins, without changing the saved role", async () => {
  const actor = await user("admin");
  const signedIn = await signIn(actor);
  upstream.get(actor)?.setRole(null);
  await expect(auth.api.listUsers({ headers: signedIn.headers, query: {} })).rejects.toThrow();
  upstream.get(actor)?.setRole("member");
  expect(
    (await auth.api.listUsers({ headers: signedIn.headers, query: {} })).total,
  ).toBeGreaterThan(0);
  const [saved] = await store.db.select().from(s.user).where(eq(s.user.id, actor));
  expect(saved).toMatchObject({ role: "admin", accessStatus: "approved" });
});

it("neither asks openJII nor counts an ordinary user calling native administration", async () => {
  const ordinary = await user();
  const signedIn = await signIn(ordinary);
  const target = await user();
  takeObservedAdministrationRefusals();
  const before = { ...openjii.state };
  for (const [path, body] of [
    ["set-role", { userId: target, role: "admin" }],
    ["revoke-user-sessions", { userId: target }],
  ] as const)
    expect((await http(`/admin/${path}`, body, signedIn.headers)).ok).toBe(false);
  expect(openjii.state.roleChecks).toBe(before.roleChecks);
  expect(openjii.state.sessionChecks).toBe(before.sessionChecks);
  expect(takeObservedAdministrationRefusals()).toBe(0);
});
