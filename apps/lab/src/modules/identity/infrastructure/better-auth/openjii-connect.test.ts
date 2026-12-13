import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import type { Server } from "node:http";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";

import * as s from "../../../../db/schema.ts";
import { testDatabase } from "../../../../testing/database.ts";
import { connectOpenjii } from "../../../../testing/openjii-membership.ts";
import { TERMS_VERSION } from "../../core/models/terms-version.ts";
import { createAuth } from "./auth.server.ts";

let store: Awaited<ReturnType<typeof testDatabase>>;
let upstream: Server;
let auth: ReturnType<typeof createAuth>;
let cookie = "";
let subject = "remote-member";
let unavailable = false;
let checks = 0;
let organizationRole: string | null = "member";
const origin = "http://localhost:3161";
const upstreamCookie = "better-auth.dev.session_token=connect-fixture";
const env = {
  BETTER_AUTH_SECRET: "fixture-connect-only-secret-1234567890123456",
  BETTER_AUTH_URL: origin,
  AUTH_PROVIDERS: "github,openjii",
  AUTH_GITHUB_CLIENT_ID: "fixture",
  AUTH_GITHUB_CLIENT_SECRET: "fixture",
  OPENJII_AUTH_URL: "",
  OPENJII_ADMIN_ORG_ID: "1beb5413-3b39-4d16-81b9-87ea686dfb45",
  OPENJII_SESSION_COOKIE: "better-auth.dev.session_token",
  OPENJII_LOGIN_URL: "http://localhost:3000/login",
  SEEDS_PILOT: "",
};
beforeAll(async () => {
  store = await testDatabase(4, true);
  upstream = createServer((req, res) => {
    res.setHeader("Content-Type", "application/json");
    checks++;
    if (unavailable) {
      res.statusCode = 503;
      res.end("private-upstream-body");
      return;
    }
    if (req.headers.cookie !== upstreamCookie) {
      res.end("null");
      return;
    }
    if (req.url?.startsWith("/get-session"))
      res.end(
        JSON.stringify({
          session: {
            userId: subject,
            expiresAt: new Date(Date.now() + 86400000).toISOString(),
          },
          user: {
            id: subject,
            name: "Remote member",
            email: "different@example.invalid",
            emailVerified: true,
            registered: false,
            image: null,
          },
        }),
      );
    else if (organizationRole) res.end(JSON.stringify({ role: organizationRole }));
    else {
      res.statusCode = 403;
      res.end(JSON.stringify({ code: "YOU_ARE_NOT_A_MEMBER_OF_THIS_ORGANIZATION" }));
    }
  });
  upstream.listen(0, "127.0.0.1");
  await once(upstream, "listening");
  const address = upstream.address();
  if (!address || typeof address === "string") throw new Error("Fixture address");
  env.OPENJII_AUTH_URL = `http://127.0.0.1:${address.port}`;
  auth = createAuth(env, store.db);
  await store.db.insert(s.notificationSettings).values({
    channel: "email",
    enabled: true,
    events: ["openjii_account_connected"],
  });
  await store.db.insert(s.user).values({
    id: "connect-owner",
    name: "Original",
    email: "original@example.invalid",
    emailVerified: true,
    role: "admin",
    accessStatus: "approved",
  });
  await store.db.insert(s.account).values({
    id: "connect-github",
    providerId: "github",
    accountId: "90000121",
    userId: "connect-owner",
  });
  await store.db
    .insert(s.termsAcceptances)
    .values({ userId: "connect-owner", version: TERMS_VERSION });
  const session = await (await auth.$context).internalAdapter.createSession("connect-owner");
  const { makeSignature } = await import("better-auth/crypto");
  cookie = `jii-assets.session_token=${encodeURIComponent(`${session.token}.${await makeSignature(session.token, env.BETTER_AUTH_SECRET)}`)}`;
});
beforeEach(async () => {
  await store.db.delete(s.authRateLimits);
  subject = "remote-member";
  unavailable = false;
  organizationRole = "member";
  env.SEEDS_PILOT = "";
});
afterAll(async () => {
  if (upstream) await new Promise<void>((resolve) => upstream.close(() => resolve()));
  await store?.dispose();
});
async function call(
  path: string,
  body: unknown = {},
  localCookie = cookie,
  remote = upstreamCookie,
) {
  return auth.handler(
    new Request(`${origin}/api/auth/${path}`, {
      method: "POST",
      headers: {
        Origin: origin,
        "Content-Type": "application/json",
        cookie: [localCookie, remote].filter(Boolean).join("; "),
      },
      body: JSON.stringify(body),
    }),
  );
}
it("connects a live differently named openJII identity to the same GitHub Lab account", async () => {
  const preview = await call("connect/openjii/prepare");
  expect(preview.status).toBe(200);
  const prepared = await preview.json();
  expect(prepared).toMatchObject({
    name: "Remote member",
    email: "different@example.invalid",
  });
  expect(prepared.challenge).toEqual(expect.any(String));
  const committed = await call("connect/openjii/confirm", {
    challenge: prepared.challenge,
  });
  expect(committed.status).toBe(200);
  const nextCookie = committed.headers
    .getSetCookie()
    .find((value) => value.startsWith("jii-assets.session_token="))
    ?.split(";")[0];
  expect(nextCookie).toBeTruthy();
  if (!nextCookie) throw new Error("Missing rotated cookie");
  expect(await auth.api.getSession({ headers: new Headers({ cookie }) })).toBeNull();
  cookie = nextCookie;
  const current = await auth.api.getSession({
    headers: new Headers({ cookie }),
  });
  expect(current?.session).not.toHaveProperty("authAccountId");
  expect(current?.user).toMatchObject({
    id: "connect-owner",
    name: "Original",
    email: "original@example.invalid",
    role: "admin",
    accessStatus: "approved",
  });
  expect(
    await store.db.select().from(s.account).where(eq(s.account.userId, "connect-owner")),
  ).toHaveLength(2);

  const notices = await store.db
    .select()
    .from(s.notificationOutbox)
    .where(eq(s.notificationOutbox.recipientUserId, "connect-owner"));
  expect(notices).toHaveLength(1);
  expect(notices[0].channel).toBe("email");
  expect(notices[0].message).toMatchObject({
    event: "openjii_account_connected",
  });
  expect(JSON.stringify(notices[0].message)).not.toContain("different@example.invalid");
  expect(
    (await call("connect/openjii/confirm", { challenge: prepared.challenge })).status,
  ).not.toBe(200);
  const login = await call("sign-in/openjii", { redirect: "/account" }, "");
  expect(login.status).toBe(200);
  const openjiiCookie = login.headers
    .getSetCookie()
    .find((value) => value.startsWith("jii-assets.session_token="))
    ?.split(";")[0];
  expect(
    (
      await auth.api.getSession({
        headers: new Headers({ cookie: `${openjiiCookie}; ${upstreamCookie}` }),
      })
    )?.user.id,
  ).toBe("connect-owner");
});

async function member(id: string, role = "user", terms = true) {
  await store.db.insert(s.user).values({
    id,
    name: "Local member",
    email: `${id}@example.invalid`,
    emailVerified: true,
    role,
    accessStatus: "approved",
  });
  await store.db.insert(s.account).values({
    id: `${id}-github`,
    userId: id,
    providerId: "github",
    accountId: `provider-${id}`,
  });
  if (terms)
    await store.db.insert(s.termsAcceptances).values({ userId: id, version: TERMS_VERSION });
  const session = await (await auth.$context).internalAdapter.createSession(id);
  const { makeSignature } = await import("better-auth/crypto");
  return `jii-assets.session_token=${encodeURIComponent(`${session.token}.${await makeSignature(session.token, env.BETTER_AUTH_SECRET)}`)}`;
}
it("explicitly consumes the confirmation challenge before session rotation", async () => {
  const local = await member("challenge-consumption-owner");
  subject = "challenge-consumption-subject";
  await store.inspect
    .unsafe(`CREATE FUNCTION require_consumed_connection_challenge() RETURNS trigger LANGUAGE plpgsql AS $$
	BEGIN
	 IF OLD.user_id = 'challenge-consumption-owner' AND EXISTS (
	  SELECT 1 FROM account_connection_challenges WHERE session_id = OLD.id
	 ) THEN RAISE EXCEPTION 'Consume challenge before rotating session'; END IF;
	 RETURN OLD;
	END $$;
	CREATE TRIGGER require_consumed_connection_challenge BEFORE DELETE ON "session"
	FOR EACH ROW EXECUTE FUNCTION require_consumed_connection_challenge()`);
  const preview = await call("connect/openjii/prepare", {}, local);
  expect(preview.status).toBe(200);
  const prepared = await preview.json();
  expect(
    await store.db
      .select()
      .from(s.accountConnectionChallenges)
      .where(eq(s.accountConnectionChallenges.userId, "challenge-consumption-owner")),
  ).toHaveLength(1);
  const confirmed = await call("connect/openjii/confirm", { challenge: prepared.challenge }, local);
  expect(confirmed.status).toBe(200);
  expect(
    await store.db
      .select()
      .from(s.accountConnectionChallenges)
      .where(eq(s.accountConnectionChallenges.userId, "challenge-consumption-owner")),
  ).toHaveLength(0);
});
it("connects a pending Equipment user only with live organization proof, without approving Equipment", async () => {
  const local = await member("seed-only-connection");
  await store.db
    .update(s.user)
    .set({ accessStatus: "pending" })
    .where(eq(s.user.id, "seed-only-connection"));
  env.SEEDS_PILOT = JSON.stringify({
    mode: "organization",
    organizationId: "1beb5413-3b39-4d16-81b9-87ea686dfb45",
  });
  subject = "seed-only-subject";
  const preview = await call("connect/openjii/prepare", {}, local);
  expect(preview.status).toBe(200);
  const prepared = await preview.json();
  organizationRole = null;
  expect(
    (await call("connect/openjii/confirm", { challenge: prepared.challenge }, local)).status,
  ).toBe(403);
  expect(
    await store.db
      .select()
      .from(s.accountConnections)
      .where(eq(s.accountConnections.userId, "seed-only-connection")),
  ).toHaveLength(0);
  organizationRole = "member";
  expect(
    (await call("connect/openjii/confirm", { challenge: prepared.challenge }, local)).status,
  ).toBe(200);
  expect(
    (await store.db.select().from(s.user).where(eq(s.user.id, "seed-only-connection")))[0]
      .accessStatus,
  ).toBe("pending");
});
it("refuses anonymous, sibling-origin, missing upstream, disabled provider and unapproved calls", async () => {
  const local = await member("connect-refusals");
  expect((await call("connect/openjii/prepare", {}, "", "")).status).not.toBe(200);
  expect((await call("connect/openjii/prepare", {}, local, "")).status).toBe(401);
  const cross = await auth.handler(
    new Request(`${origin}/api/auth/connect/openjii/prepare`, {
      method: "POST",
      headers: {
        Origin: "http://sibling.invalid",
        "Content-Type": "application/json",
        cookie: `${local}; ${upstreamCookie}`,
      },
      body: "{}",
    }),
  );
  expect(cross.status).toBe(403);
  const disabled = createAuth({ ...env, AUTH_PROVIDERS: "github" }, store.db);
  expect(
    (
      await disabled.handler(
        new Request(`${origin}/api/auth/connect/openjii/prepare`, {
          method: "POST",
          headers: { Origin: origin, cookie: local },
        }),
      )
    ).status,
  ).toBe(404);
  const noTerms = await member("connect-no-terms", "user", false);
  expect((await call("connect/openjii/prepare", {}, noTerms)).status).toBe(403);
  await store.db
    .update(s.user)
    .set({ accessStatus: "pending" })
    .where(eq(s.user.id, "connect-refusals"));
  expect((await call("connect/openjii/prepare", {}, local)).status).toBe(403);
  expect(
    await store.db
      .select()
      .from(s.accountConnectionChallenges)
      .where(eq(s.accountConnectionChallenges.userId, "connect-refusals")),
  ).toHaveLength(0);
});
it("binds challenges to the Lab session and live subject, and expires them", async () => {
  const first = await member("connect-first");
  const other = await member("connect-second");
  subject = "remote-bound";
  const prepared = await (await call("connect/openjii/prepare", {}, first)).json();
  expect(
    (await call("connect/openjii/confirm", { challenge: prepared.challenge }, other)).status,
  ).toBe(409);
  subject = "remote-changed";
  expect(
    (await call("connect/openjii/confirm", { challenge: prepared.challenge }, first)).status,
  ).toBe(409);
  subject = "remote-bound";
  await store.db
    .update(s.accountConnectionChallenges)
    .set({ expiresAt: new Date(0) })
    .where(eq(s.accountConnectionChallenges.userId, "connect-first"));
  expect(
    (await call("connect/openjii/confirm", { challenge: prepared.challenge }, first)).status,
  ).toBe(409);
  expect(
    await store.db.select().from(s.account).where(eq(s.account.userId, "connect-first")),
  ).toHaveLength(1);
});
it("rejects already-owned subjects and lets only one competing account connect", async () => {
  const first = await member("connect-race-a");
  const second = await member("connect-race-b");
  subject = "remote-race";
  const one = await (await call("connect/openjii/prepare", {}, first)).json();
  const two = await (await call("connect/openjii/prepare", {}, second)).json();
  const results = await Promise.all([
    call("connect/openjii/confirm", { challenge: one.challenge }, first),
    call("connect/openjii/confirm", { challenge: two.challenge }, second),
  ]);
  expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
  const third = await member("connect-race-c");
  expect((await call("connect/openjii/prepare", {}, third)).status).toBe(409);
  expect(
    await store.db.select().from(s.account).where(eq(s.account.accountId, "remote-race")),
  ).toHaveLength(1);
});
it("rolls back account, proof, rotation and audit together without logging driver details", async () => {
  const local = await member("connect-rollback");
  subject = "remote-rollback";
  const prepared = await (await call("connect/openjii/prepare", {}, local)).json();
  await store.inspect.unsafe(
    `CREATE FUNCTION fail_connection_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.kind = 'openjii_account_connected' THEN RAISE EXCEPTION 'private-driver-detail'; END IF; RETURN NEW; END $$`,
  );
  await store.inspect.unsafe(
    `CREATE TRIGGER fail_connection_audit BEFORE INSERT ON events FOR EACH ROW EXECUTE FUNCTION fail_connection_audit()`,
  );
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    const failed = await call("connect/openjii/confirm", { challenge: prepared.challenge }, local);
    expect(failed.status).toBe(500);
    expect(await failed.text()).not.toContain("private-driver-detail");
    expect(log.mock.calls.flat().join(" ")).not.toContain("private-driver-detail");
    expect(
      await store.db.select().from(s.account).where(eq(s.account.userId, "connect-rollback")),
    ).toHaveLength(1);
    expect(
      await store.db
        .select()
        .from(s.accountConnections)
        .where(eq(s.accountConnections.userId, "connect-rollback")),
    ).toHaveLength(0);
    expect((await auth.api.getSession({ headers: new Headers({ cookie: local }) }))?.user.id).toBe(
      "connect-rollback",
    );
  } finally {
    log.mockRestore();
    await store.inspect.unsafe("DROP TRIGGER fail_connection_audit ON events");
    await store.inspect.unsafe("DROP FUNCTION fail_connection_audit()");
  }
  expect(
    (await call("connect/openjii/confirm", { challenge: prepared.challenge }, local)).status,
  ).toBe(200);
});
it("preserves GitHub sessions through upstream outages and rejects unexplained duplicate identities", async () => {
  const before = checks;
  unavailable = true;
  expect((await auth.api.getSession({ headers: new Headers({ cookie }) }))?.user.id).toBe(
    "connect-owner",
  );
  expect(checks).toBe(before);
  unavailable = false;
  const local = await member("connect-duplicate");
  await store.db.insert(s.account).values({
    id: "unreviewed-openjii",
    userId: "connect-duplicate",
    providerId: "openjii",
    accountId: "unreviewed-subject",
  });
  expect(await auth.api.getSession({ headers: new Headers({ cookie: local }) })).toBeNull();
});
it("blocks ordinary unlinking and allows only another approved administrator to remove connected GitHub", async () => {
  const ordinary = await member("connect-ordinary");
  expect((await call("unlink-account", { providerId: "github" }, cookie)).status).toBe(403);
  expect(
    (
      await call(
        "admin/remove-github-sign-in",
        { userId: "connect-owner", reason: "Confirmed openJII adoption" },
        ordinary,
      )
    ).status,
  ).toBe(403);
  expect(
    (
      await call(
        "admin/remove-github-sign-in",
        { userId: "connect-owner", reason: "Confirmed openJII adoption" },
        cookie,
      )
    ).status,
  ).toBe(403);
  const admin = await member("connect-deputy", "admin");
  // A GitHub-only administrator has no live JII membership proof.
  expect(
    (
      await call(
        "admin/remove-github-sign-in",
        { userId: "connect-owner", reason: "Confirmed openJII adoption" },
        admin,
      )
    ).status,
  ).toBe(403);
  await connectOpenjii(store.db, "connect-deputy", "connect-deputy-github", "deputy-openjii");
  subject = "deputy-openjii";
  organizationRole = null;
  expect(
    (
      await call(
        "admin/remove-github-sign-in",
        { userId: "connect-owner", reason: "Confirmed openJII adoption" },
        admin,
      )
    ).status,
  ).toBe(403);
  organizationRole = "member";
  expect(
    (
      await call(
        "admin/remove-github-sign-in",
        { userId: "connect-owner", reason: "Confirmed openJII adoption" },
        admin,
      )
    ).status,
  ).toBe(200);
  expect(
    (await store.db.select().from(s.account).where(eq(s.account.userId, "connect-owner"))).map(
      (a) => a.providerId,
    ),
  ).toEqual(["openjii"]);
  expect(await auth.api.getSession({ headers: new Headers({ cookie }) })).toBeNull();
  const events = await store.db
    .select()
    .from(s.events)
    .where(eq(s.events.kind, "github_sign_in_removed"));
  expect(events).toHaveLength(1);
  expect(events[0].actor).toBe("connect-deputy");
  const { isRetiredProviderIdentity } =
    await import("../repositories/admission.repository.server.ts");
  expect(await isRetiredProviderIdentity(store.db, "github", "90000121")).toBe(true);
  subject = "remote-member";
  const login = await call("sign-in/openjii", { redirect: "/account" }, "");
  expect(login.status).toBe(200);
  const next = login.headers
    .getSetCookie()
    .find((value) => value.startsWith("jii-assets.session_token="))
    ?.split(";")[0];
  expect(
    (
      await auth.api.getSession({
        headers: new Headers({ cookie: `${next}; ${upstreamCookie}` }),
      })
    )?.user,
  ).toMatchObject({
    id: "connect-owner",
    email: "original@example.invalid",
    name: "Original",
  });
});

it("refuses closure or ban between preview and confirmation, preserving existing identity", async () => {
  const local = await member("connect-closed");
  subject = "remote-closed";
  const prepared = await (await call("connect/openjii/prepare", {}, local)).json();
  await store.db.insert(s.accountClosures).values({ userId: "connect-closed" });
  expect(
    (await call("connect/openjii/confirm", { challenge: prepared.challenge }, local)).status,
  ).not.toBe(200);
  expect(
    await store.db.select().from(s.account).where(eq(s.account.userId, "connect-closed")),
  ).toHaveLength(1);
  const banned = await member("connect-banned");
  subject = "remote-banned";
  const next = await (await call("connect/openjii/prepare", {}, banned)).json();
  await store.db.update(s.user).set({ banned: true }).where(eq(s.user.id, "connect-banned"));
  expect(
    (await call("connect/openjii/confirm", { challenge: next.challenge }, banned)).status,
  ).not.toBe(200);
  expect(
    await store.db.select().from(s.account).where(eq(s.account.userId, "connect-banned")),
  ).toHaveLength(1);
});
it("exports both provider identities and connection time without challenge/session credentials", async () => {
  const { exportPersonalData } =
    await import("../../../privacy/infrastructure/repositories/personal-data.repository.server.ts");
  const exported = await exportPersonalData(store.db, "connect-owner");
  expect(exported.accounts.map((a) => a.provider)).toEqual(["openjii"]);
  expect(exported.accountConnections).toHaveLength(1);
  expect(JSON.stringify(exported)).not.toContain("tokenHash");
  expect(JSON.stringify(exported)).not.toContain(upstreamCookie);
  expect(JSON.stringify(exported)).not.toContain("session_token");
});

it("owner erasure includes the linked subject in Equipment and Seed text redaction", async () => {
  const local = await member("connect-erase");
  subject = "remote-privacy-subject";
  const prepared = await (await call("connect/openjii/prepare", {}, local)).json();
  expect(
    (await call("connect/openjii/confirm", { challenge: prepared.challenge }, local)).status,
  ).toBe(200);
  const [user] = await store.db.select().from(s.user).where(eq(s.user.id, "connect-erase"));
  expect(user.openjiiUserId).toBeNull();
  const [collection] = await store.db.select().from(s.seedCollections);
  const [place] = await store.db
    .insert(s.seedPlaces)
    .values({
      organizationId: collection.organizationId,
      collectionId: collection.id,
      actorId: user.id,
      kind: "room",
      name: `Box for ${subject}`,
    })
    .returning();
  const [location] = await store.db
    .insert(s.locations)
    .values({
      name: `Notes for ${subject}`,
      address: "Local fixture",
      kind: "storage",
    })
    .returning();
  const caseId = randomUUID();
  await store.db.insert(s.privacyRequests).values({
    id: caseId,
    userId: user.id,
    kind: "erasure",
    status: "approved",
    decidedBy: "connect-deputy",
    decisionReason: "Approved connected-account erasure",
  });
  const owner = drizzle(store.inspect, { schema: s });
  const { runApprovedErasure } =
    await import("../../../privacy/application/services/privacy-owner.server.ts");
  expect(await runApprovedErasure(owner, caseId, "connect-deputy", false)).toMatchObject({
    seedActors: 1,
    seedTextRows: 1,
  });
  expect(
    (await store.db.select().from(s.seedPlaces).where(eq(s.seedPlaces.id, place.id)))[0].name,
  ).toContain(subject);
  await runApprovedErasure(owner, caseId, "connect-deputy", true);
  expect(
    (await store.db.select().from(s.seedPlaces).where(eq(s.seedPlaces.id, place.id)))[0].name,
  ).not.toContain(subject);
  const [redacted] = await store.db
    .select()
    .from(s.locations)
    .where(eq(s.locations.id, location.id));
  expect(redacted.name).not.toContain(subject);
  expect(
    await store.db
      .select()
      .from(s.accountConnections)
      .where(eq(s.accountConnections.userId, user.id)),
  ).toHaveLength(0);
  expect(await store.db.select().from(s.account).where(eq(s.account.userId, user.id))).toHaveLength(
    0,
  );
});
