import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, expect, it, vi } from "vitest";

import type * as ClientModule from "../../../db/client.server.ts";
import * as s from "../../../db/schema.ts";
import { testDatabase } from "../../../testing/database.ts";
import { connectOpenjii, startOpenjiiMembership } from "../../../testing/openjii-membership.ts";
import { executeWorkflow } from "../../equipment/application/services/register-workflow.server.ts";
import { TERMS_VERSION } from "../../identity/core/models/terms-version.ts";
import type * as AuthModule from "../../identity/infrastructure/better-auth/auth.server.ts";
import { createAuth } from "../../identity/infrastructure/better-auth/auth.server.ts";
import { runApprovedErasure } from "../application/services/privacy-owner.server.ts";
import { cleanupExpiredAuth } from "../application/use-cases/cleanup-expired-auth/cleanup-expired-auth.server.ts";
import { decidePrivacyRequest } from "../application/use-cases/decide-privacy-request/decide-privacy-request.server.ts";
import { exportPersonalData } from "../infrastructure/repositories/personal-data.repository.server.ts";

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
vi.mock("../../identity/infrastructure/better-auth/auth.server.ts", async (original) => ({
  ...(await original<typeof AuthModule>()),
  auth: runtime.auth,
}));
vi.mock("../../../db/client.server.ts", async (original) => ({
  ...(await original<typeof ClientModule>()),
  database: runtime.database,
}));

import { getRegister, runWorkflow } from "../../equipment/presentation/register.functions.ts";
import { ensureSession } from "../../identity/presentation/auth.functions.ts";
import { downloadReviewedPersonData } from "./privacy-person.functions.ts";
import * as privacy from "./privacy.functions.ts";

let store: Awaited<ReturnType<typeof testDatabase>>;
let auth: ReturnType<typeof createAuth>;
let openjii: Awaited<ReturnType<typeof startOpenjiiMembership>>;
let adminOpenjii: string;
let personId: string;
let otherPersonId: string;
let locationId: string;
let typeId: string;
let assetId: string;
let requestId: string;
let allocationId: string;
let subjectEventId: string;
const admin = { id: "privacy-admin", role: "admin" };
const target = "privacy-target";
const env: Record<string, string> = {
  BETTER_AUTH_SECRET: "privacy-fixture-only-secret-1234567890123456",
  BETTER_AUTH_URL: "http://localhost:3125",
  AUTH_PROVIDERS: "github,openjii",
  AUTH_GITHUB_CLIENT_ID: "fixture",
  AUTH_GITHUB_CLIENT_SECRET: "fixture",
};
beforeAll(async () => {
  store = await testDatabase(5, true);
  openjii = await startOpenjiiMembership();
  Object.assign(env, openjii.environment);
  auth = createAuth(env, store.db);
  runtime.auth.mockReturnValue(auth);
  runtime.database.mockReturnValue(store);
  for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
  for (const [id, name, status, role] of [
    [admin.id, "Administrator", "approved", "admin"],
    [target, "P", "approved", "user"],
    ["third-user", "Third Person Secret", "approved", "user"],
    ["pending-user", "Pending", "pending", "user"],
    ["revoked-user", "Revoked", "revoked", "user"],
  ]) {
    await store.db.insert(s.user).values({
      id,
      name,
      accessStatus: status,
      role,
      email: `${id}@example.invalid`,
      emailVerified: true,
      openjiiUserId: id === target ? "target-openjii-subject" : null,
    });
    await store.db.insert(s.account).values({
      id: `${id}-account`,
      userId: id,
      accountId: `${id}-provider`,
      providerId: "github",
      accessToken: "credential-must-never-export",
      refreshToken: "refresh-must-never-export",
      idToken: "id-token-must-never-export",
    });
  }
  const connected = await connectOpenjii(store.db, admin.id, `${admin.id}-account`);
  adminOpenjii = openjii.session(connected.subject).cookie;
  [{ id: personId }] = await store.db
    .insert(s.people)
    .values({
      name: "Private Target",
      email: "contact-target@example.invalid",
      userId: target,
      openjiiUserId: "target-openjii-subject",
    })
    .returning();
  [{ id: otherPersonId }] = await store.db
    .insert(s.people)
    .values({
      name: "Third Person Secret",
      email: "third-secret@example.invalid",
      userId: "third-user",
    })
    .returning();
  // An explicitly linked other account must never be claimed through email.
  await store.db.insert(s.people).values({
    name: "Other account contact",
    email: `${target}@example.invalid`,
    userId: admin.id,
  });
  // A verified-email match cannot claim a different operator's contact.
  await store.db
    .update(s.user)
    .set({ openjiiUserId: "different-operator" })
    .where(eq(s.user.id, "third-user"));
  await store.db.insert(s.people).values({
    name: "Ambiguous Bob Contact",
    email: `${target.toUpperCase()}@example.invalid`,
    openjiiUserId: "different-operator",
  });
  [{ id: locationId }] = await store.db
    .insert(s.locations)
    .values({ name: "Store", address: "Institute", kind: "storage" })
    .returning();
  [{ id: typeId }] = await store.db
    .insert(s.assetTypes)
    .values({
      key: "privacy-fixture",
      name: "Instrument",
      labelPrefix: "PRV",
      fieldSchema: {
        p: { type: "text", required: true, maxLength: 20 },
        short: { type: "text", required: true, maxLength: 1 },
        optional: { type: "text", required: false },
        day: { type: "date", required: true },
        count: { type: "number", required: true, min: 0, max: 10 },
        enabled: { type: "boolean", required: true },
      },
    })
    .returning();
  [{ id: assetId }] = await store.db
    .insert(s.assets)
    .values({
      assetTag: "PRV-0001",
      fieldValues: {
        p: "Private Target",
        short: "P",
        optional: "Private Target",
        day: "2026-10-30",
        count: 0,
        enabled: false,
      },
      typeId,
      serialNumber: "serial-one",
      lastSeenBy: "TARGET-OPENJII-SUBJECT",
      lastSeenLat: 52,
      lastSeenLon: 5,
    })
    .returning();
  [{ id: requestId }] = await store.db
    .insert(s.requests)
    .values({
      requesterPersonId: personId,
      typeId,
      quantity: 1,
      locationId,
      startsAt: new Date(),
      endsAt: new Date(Date.now() + 86400000),
      notes: "Shared free text about Third Person Secret",
      decidedBy: admin.id,
      status: "fulfilled",
    })
    .returning();
  [{ id: allocationId }] = await store.db
    .insert(s.allocations)
    .values({
      assetId,
      personId,
      locationId,
      startsAt: new Date(),
      status: "active",
      createdBy: admin.id,
      requestId,
      notes: "Private custody note",
    })
    .returning();
  [{ id: subjectEventId }] = await store.db
    .insert(s.events)
    .values({
      actor: admin.id,
      assetId,
      kind: "allocated",
      payload: {
        personId,
        allocationId,
        requestId,
        before: {
          name: "Private Target",
          email: "contact-target@example.invalid",
        },
        otherEmail: "third-secret@example.invalid",
        notes: "Third Person Secret",
      },
    })
    .returning();
  await store.db.insert(s.events).values({
    actor: target,
    kind: "note",
    assetId,
    payload: {
      notes: "Private Target contact-target@example.invalid Third Person Secret",
      nested: { otherUserId: "third-user" },
    },
  });
  await store.db.insert(s.events).values({
    actor: "third-user",
    kind: "note",
    assetId,
    payload: { notes: "Unrelated other person secret" },
  });
  await store.db.insert(s.notificationPreferences).values({ userId: target, emailEnabled: false });
  await store.db.insert(s.notificationOutbox).values({
    recipientUserId: "third-user",
    channel: "email",
    eventId: subjectEventId,
    message: {
      event: "request_fulfilled",
      requestId,
      items: "Private Target snapshot",
      startsAt: new Date().toISOString(),
      endsAt: new Date().toISOString(),
    },
  });
  await store.db.insert(s.accessRequests).values({
    userId: target,
    name: "Private Target",
    organisation: "Institute",
    reason: "Equipment work",
  });
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await openjii?.close();
  await store?.dispose();
});
async function sessionFor(userId: string) {
  const ctx = await auth.$context;
  const session = await ctx.internalAdapter.createSession(userId, false, {
    authAccountId: `${userId}-account`,
  });
  if (!session) throw new Error("Missing fixture session");
  const { makeSignature } = await import("better-auth/crypto");
  runtime.cookie = [
    `jii-assets.session_token=${encodeURIComponent(`${session.token}.${await makeSignature(session.token, env.BETTER_AUTH_SECRET)}`)}`,
    ...(userId === admin.id ? [adminOpenjii] : []),
  ].join("; ");
  return runtime.cookie;
}
it("keeps the stored contract version tied to the published terms", () => {
  expect(readFileSync("content/legal/terms.md", "utf8")).toContain(`version: "${TERMS_VERSION}"`);
});
it("gates direct private RPCs and native auth endpoints, with idempotent current-version contract evidence", async () => {
  await sessionFor(admin.id);
  await expect(ensureSession()).rejects.toThrow("Accept the current terms");
  await expect(getRegister()).rejects.toThrow("Accept the current terms");
  await expect(downloadReviewedPersonData({ data: { personId, verified: true } })).rejects.toThrow(
    "Accept the current terms",
  );
  await expect(
    runWorkflow({
      data: { action: "return", tags: ["PRV-0001"], includeChildren: false },
    }),
  ).rejects.toThrow("Accept the current terms");
  await expect(
    auth.api.listUsers({
      headers: new Headers({ cookie: runtime.cookie }),
      query: {},
    }),
  ).rejects.toThrow();
  await expect(privacy.acceptCurrentTerms({ data: { version: "old-version" } })).rejects.toThrow(
    "terms have changed",
  );
  await privacy.acceptCurrentTerms({ data: { version: TERMS_VERSION } });
  await privacy.acceptCurrentTerms({ data: { version: TERMS_VERSION } });
  expect(
    await store.db.select().from(s.termsAcceptances).where(eq(s.termsAcceptances.userId, admin.id)),
  ).toHaveLength(1);
  await expect(ensureSession()).resolves.toMatchObject({
    user: { id: admin.id },
  });
  await expect(
    auth.api.listUsers({
      headers: new Headers({ cookie: runtime.cookie }),
      query: {},
    }),
  ).resolves.toMatchObject({ total: 5 });
  await expect(store.client`update terms_acceptances set version='forged'`).rejects.toMatchObject({
    code: "42501",
  });
  // A previously accepted version cannot satisfy the current contract.
  await store.db
    .insert(s.termsAcceptances)
    .values({ userId: target, version: "previous-contract" });
  await sessionFor(target);
  await expect(ensureSession()).rejects.toThrow("Accept the current terms");
});
it("keeps rights available without terms or membership and rejects forged/anonymous identities", async () => {
  for (const id of ["pending-user", "revoked-user"]) {
    await sessionFor(id);
    await expect(privacy.getAccountPrivacy()).resolves.toMatchObject({
      activeCustody: 0,
    });
    const data = await privacy.downloadPersonalData();
    expect(data.profile.id).toBe(id);
    expect(data.people).toEqual([]);
    await expect(privacy.getPrivacyQueue()).rejects.toThrow();
    await expect(
      downloadReviewedPersonData({ data: { personId, verified: true } }),
    ).rejects.toThrow();
  }
  runtime.cookie = "jii-assets.session_token=forged";
  await expect(privacy.downloadPersonalData()).rejects.toThrow("Unauthorized");
  await expect(privacy.requestPrivacy({ data: { kind: "erasure", note: "" } })).rejects.toThrow(
    "Unauthorized",
  );
});
it("queues an eligible member's deletion request as pending without changing auth records", async () => {
  await sessionFor("revoked-user");
  const sessions = await store.db
    .select()
    .from(s.session)
    .where(eq(s.session.userId, "revoked-user"));
  const accounts = await store.db
    .select()
    .from(s.account)
    .where(eq(s.account.userId, "revoked-user"));
  const result: Awaited<ReturnType<typeof privacy.requestPrivacy>> = await Reflect.apply(
    privacy.requestPrivacy,
    undefined,
    [
      {
        data: {
          kind: "erasure",
          note: "Please review my deletion request",
          userId: target,
        },
      },
    ],
  );
  expect(result.status).toBe("pending");
  const own = await privacy.getAccountPrivacy();
  expect(own.cases).toContainEqual(
    expect.objectContaining({
      id: result.id,
      userId: "revoked-user",
      status: "pending",
    }),
  );
  expect(
    await store.db.select().from(s.session).where(eq(s.session.userId, "revoked-user")),
  ).toEqual(sessions);
  expect(
    await store.db.select().from(s.account).where(eq(s.account.userId, "revoked-user")),
  ).toEqual(accounts);
  await sessionFor(admin.id);
  expect(await privacy.getPrivacyQueue()).toContainEqual(
    expect.objectContaining({
      request: expect.objectContaining({
        id: result.id,
        userId: "revoked-user",
        status: "pending",
      }),
    }),
  );
});
it("exports subject records entered by another actor without leaking other people or credentials", async () => {
  await sessionFor(target);
  const data = await privacy.downloadPersonalData();
  expect(data.people.map((p) => p.id)).toEqual([personId]);
  expect(data.requests.map((r) => r.id)).toEqual([requestId]);
  expect(data.allocationsHeld.map((a) => a.id)).toEqual([allocationId]);
  expect(data.accessRequests[0].organisation).toBe("Institute");
  expect(data.notificationPreferences[0].emailEnabled).toBe(false);
  expect(data.auditEvents).toContainEqual(
    expect.objectContaining({
      id: subjectEventId,
      actedByMe: false,
      ownReferences: expect.arrayContaining([personId]),
    }),
  );
  expect(data.auditEvents).toHaveLength(2);
  expect(data.notifications).toHaveLength(1);
  expect(data.telemetry).toContainEqual(expect.objectContaining({ assetId, lat: 52, lon: 5 }));
  const json = JSON.stringify(data);
  for (const secret of [
    "Third Person Secret",
    "third-secret@example.invalid",
    "third-user",
    "credential-must-never-export",
    "refresh-must-never-export",
    "id-token-must-never-export",
    "Other account contact",
    "Unrelated other person secret",
  ])
    expect(json).not.toContain(secret);
});
it("exports only member preference fields and excludes administrator webhook configuration", async () => {
  await store.db.insert(s.notificationSettings).values({
    channel: "slack",
    enabled: false,
    encryptedWebhook: "encrypted-webhook-canary-not-real",
    webhookSuffix: "private-webhook-suffix-canary",
  });
  await sessionFor(target);
  const data = await privacy.downloadPersonalData();
  expect(data.notificationPreferences).toEqual([{ userId: target, emailEnabled: false }]);
  const json = JSON.stringify(data);
  for (const excluded of [
    "encryptedWebhook",
    "webhookSuffix",
    "encrypted-webhook-canary-not-real",
    "private-webhook-suffix-canary",
  ])
    expect(json).not.toContain(excluded);
});
it("keeps forged export identifiers scoped and includes only own notification recipients, snapshots and audit fields", async () => {
  await sessionFor(target);
  // An attacker can send arbitrary data to the RPC despite its TypeScript API.
  const own: Awaited<ReturnType<typeof privacy.downloadPersonalData>> = await Reflect.apply(
    privacy.downloadPersonalData,
    undefined,
    [{ data: { userId: "third-user", personId: otherPersonId } }],
  );
  expect(own.profile.id).toBe(target);
  expect(own.people.map((p) => p.id)).toEqual([personId]);
  const [notification] = await store.db
    .insert(s.notificationOutbox)
    .values({
      channel: "email",
      recipientUserId: target,
      message: {
        event: "request_created",
        requestId,
        items: "Third Person Secret",
        startsAt: "2026-01-01",
        endsAt: "2026-01-02",
      },
    })
    .returning();
  const data = await privacy.downloadPersonalData();
  expect(data.notifications).toContainEqual(
    expect.objectContaining({
      id: notification.id,
      recipientUserId: target,
      recipientAddress: `${target}@example.invalid`,
      requestSnapshot: expect.objectContaining({
        id: requestId,
        requesterPersonId: personId,
      }),
    }),
  );
  expect(data.auditEvents).toContainEqual(
    expect.objectContaining({
      id: subjectEventId,
      payload: {
        personId,
        allocationId,
        requestId,
        before: { email: "contact-target@example.invalid" },
      },
    }),
  );
  expect(data.excluded).toContain(
    "Third-party free text; available on request via the rights process at /legal/privacy.",
  );
  const json = JSON.stringify(data);
  expect(json).not.toContain("Third Person Secret");
  expect(json).not.toContain("third-user");
  expect(data.requests[0]).not.toHaveProperty("notes");
});
it("includes request notes only when the recorded author is the member and refuses oversized exports", async () => {
  const [request] = await store.db
    .insert(s.requests)
    .values({
      requesterPersonId: personId,
      typeId,
      quantity: 1,
      locationId,
      startsAt: new Date(),
      endsAt: new Date(Date.now() + 86400000),
      notes: "My own research request note",
    })
    .returning();
  await store.db.insert(s.events).values({
    actor: target,
    kind: "request_created",
    payload: { requestId: request.id },
  });
  const data = await privacy.downloadPersonalData();
  expect(data.requests).toContainEqual(
    expect.objectContaining({
      id: request.id,
      notes: "My own research request note",
    }),
  );
  await expect(
    exportPersonalData(store.db, target, { maxBytes: 1, maxRecords: 10000 }),
  ).rejects.toThrow("reviewed copy");
  await expect(
    exportPersonalData(store.db, target, { maxBytes: 10485760, maxRecords: 1 }),
  ).rejects.toThrow("reviewed copy");
  // Each source collection fits three rows; their combined scope does not.
  await expect(
    exportPersonalData(store.db, target, { maxBytes: 10485760, maxRecords: 3 }),
  ).rejects.toThrow("reviewed copy");
});
it("records blocked requests, prevents direct custody bypass and requires a human retention reason/date", async () => {
  await sessionFor(target);
  const closure = await privacy.requestPrivacy({
    data: { kind: "closure", note: "Please close my account" },
  });
  const erasure = await privacy.requestPrivacy({
    data: { kind: "erasure", note: "Please erase my data" },
  });
  expect(closure.status).toBe("blocked");
  expect(erasure.status).toBe("blocked");
  await expect(
    privacy.requestPrivacy({ data: { kind: "erasure", note: "Duplicate" } }),
  ).rejects.toThrow("already");
  expect((await privacy.getAccountPrivacy()).cases.every((r) => r.status === "blocked")).toBe(true);
  for (const [id, decision] of [
    [closure.id, "close"],
    [erasure.id, "approveErasure"],
  ] as const)
    await expect(
      decidePrivacyRequest(store.db, admin, {
        id,
        decision,
        reason: "Reviewed equipment obligations",
        reviewed: true,
      }),
    ).rejects.toThrow("Return all active custody");
  await expect(
    decidePrivacyRequest(store.db, admin, {
      id: erasure.id,
      decision: "retain",
      reason: "Custody obligation remains",
      reviewed: true,
    }),
  ).rejects.toThrow("future review date");
  await decidePrivacyRequest(store.db, admin, {
    id: erasure.id,
    decision: "retain",
    reason: "Keep custody evidence until equipment is returned",
    reviewAt: new Date(Date.now() + 86400000).toISOString(),
    reviewed: true,
  });
  const owner = drizzle(store.inspect, { schema: s });
  await expect(runApprovedErasure(owner, erasure.id, admin.id, true)).rejects.toThrow("approved");
  await executeWorkflow(store.db, admin, {
    action: "return",
    tags: ["PRV-0001"],
    includeChildren: false,
  });
  await decidePrivacyRequest(store.db, admin, {
    id: erasure.id,
    decision: "approveErasure",
    reason: "Reviewed all references and free text; no continuing retention is needed",
    reviewed: true,
  });
  expect(await store.db.select().from(s.session).where(eq(s.session.userId, target))).toHaveLength(
    0,
  );
  await expect(privacy.downloadPersonalData()).rejects.toThrow("Unauthorized");
  await expect(
    executeWorkflow(store.db, admin, {
      action: "allocate",
      tags: ["PRV-0001"],
      includeChildren: false,
      personId,
      locationId,
      expectedEndAt: null,
      projectId: null,
    }),
  ).rejects.toThrow("no longer accepting loans");
});
it("enforces owner-only event redaction and preserves append-only protection during and after erasure", async () => {
  const [request] = await store.db
    .select()
    .from(s.privacyRequests)
    .where(and(eq(s.privacyRequests.kind, "erasure"), eq(s.privacyRequests.userId, target)));
  await expect(runApprovedErasure(store.db, request.id, admin.id, true)).rejects.toThrow(
    "offline database owner",
  );
  await expect(
    store.client`insert into privacy_owner.event_redactions(event_id,case_id,actor,payload) values (${subjectEventId},${request.id},'forged','{}')`,
  ).rejects.toMatchObject({ code: "42501" });
  await expect(
    store.inspect`update events set payload='{}' where id=${subjectEventId}`,
  ).rejects.toThrow("append-only");
  await expect(
    store.client`select set_config('equipment.privacy_override','true',true); update events set actor='forged'`,
  ).rejects.toThrow();
  const owner = drizzle(store.inspect, { schema: s });
  const dryRun = await runApprovedErasure(owner, request.id, admin.id);
  expect(dryRun.execute).toBe(false);
  expect(await store.db.select().from(s.user).where(eq(s.user.id, target))).toHaveLength(1);
  const result = await runApprovedErasure(owner, request.id, admin.id, true);
  expect(result.events).toBeGreaterThan(2);
  expect(await store.db.select().from(s.user).where(eq(s.user.id, target))).toHaveLength(0);
  expect(await store.db.select().from(s.account).where(eq(s.account.userId, target))).toHaveLength(
    0,
  );
  const [person] = await store.db.select().from(s.people).where(eq(s.people.id, personId));
  expect(person).toMatchObject({
    name: "Former account",
    email: null,
    openjiiUserId: null,
    userId: result.tombstone,
  });
  const [allocation] = await store.db
    .select()
    .from(s.allocations)
    .where(eq(s.allocations.id, allocationId));
  expect(allocation).toMatchObject({
    personId,
    assetId,
    requestId,
    status: "ended",
    notes: null,
  });
  const [event] = await store.db.select().from(s.events).where(eq(s.events.id, subjectEventId));
  expect(event).toMatchObject({
    kind: "allocated",
    assetId,
    payload: { personId, allocationId, requestId, privacyRedacted: true },
  });
  const events = await store.db.select().from(s.events);
  expect(JSON.stringify(events)).not.toContain("Private Target");
  expect(JSON.stringify(events)).not.toContain("contact-target@example.invalid");
  expect(events).toContainEqual(
    expect.objectContaining({ kind: "privacy_erased", actor: admin.id }),
  );
  const [outbox] = await store.db.select().from(s.notificationOutbox);
  expect(outbox).toMatchObject({
    status: "skipped",
    recipientUserId: "third-user",
    message: { requestId: null, items: "" },
  });
  const [asset] = await store.db.select().from(s.assets).where(eq(s.assets.id, assetId));
  expect(asset).toMatchObject({
    lastSeenBy: null,
    lastSeenLat: null,
    lastSeenLon: null,
  });
  const { validateTypeFields } = await import("../../equipment/core/rules/type-fields.ts");
  const [type] = await store.db.select().from(s.assetTypes).where(eq(s.assetTypes.id, typeId));
  expect(validateTypeFields(type.fieldSchema, asset.fieldValues)).toEqual({
    p: "redacted",
    short: "r",
    day: "2026-10-30",
    count: 0,
    enabled: false,
  });
  const [bob] = await store.db
    .select()
    .from(s.people)
    .where(eq(s.people.openjiiUserId, "different-operator"));
  expect(bob.name).toBe("Ambiguous Bob Contact");
  const { operatorIdentifierHash } = await import("../core/rules/privacy-identifiers.server.ts");
  expect(
    await store.db
      .select()
      .from(s.telemetryPrivacySuppressions)
      .where(
        eq(
          s.telemetryPrivacySuppressions.identifierHash,
          operatorIdentifierHash("different-operator"),
        ),
      ),
  ).toHaveLength(0);
  await expect(
    store.inspect`update events set actor='forged' where id=${subjectEventId}`,
  ).rejects.toThrow("append-only");
  await expect(store.client`delete from events`).rejects.toMatchObject({
    code: "42501",
  });
  expect(await store.inspect`select * from privacy_owner.event_redactions`).toHaveLength(0);
  await expect(runApprovedErasure(owner, request.id, admin.id, true)).rejects.toThrow("approved");
  await expect(
    executeWorkflow(
      store.db,
      { id: target, role: "user" },
      {
        action: "note",
        tag: "PRV-0001",
        notes: "A late request must not restore this actor",
      },
    ),
  ).rejects.toThrow("acting account is closed");
  const lateEvents = await store.db.select().from(s.events).where(eq(s.events.actor, target));
  expect(lateEvents).toHaveLength(0);
  const [other] = await store.db.select().from(s.people).where(eq(s.people.id, otherPersonId));
  expect(other.name).toBe("Third Person Secret");
});
it("blocks native remove-user paths even for an accepted administrator", async () => {
  await sessionFor(admin.id);
  for (const path of ["/delete-user", "/admin/remove-user"]) {
    const response = await auth.handler(
      new Request(`${env.BETTER_AUTH_URL}/api/auth${path}`, {
        method: "POST",
        headers: {
          cookie: runtime.cookie,
          origin: env.BETTER_AUTH_URL,
          "content-type": "application/json",
        },
        body: JSON.stringify({ userId: "third-user" }),
      }),
    );
    expect(response.status).toBe(403);
  }
});
it("physically removes expired auth rows while preserving current credentials and evidence", async () => {
  await store.db.insert(s.verification).values([
    {
      id: "expired",
      identifier: "fixture-expired",
      value: "credential",
      expiresAt: new Date(0),
    },
    {
      id: "fresh",
      identifier: "fixture-fresh",
      value: "credential",
      expiresAt: new Date(Date.now() + 86400000),
    },
  ]);
  await store.db.insert(s.session).values({
    id: "expired-session",
    userId: admin.id,
    token: "expired-fixture",
    expiresAt: new Date(0),
  });
  const result = await cleanupExpiredAuth(store.db);
  expect(result).toEqual({ sessions: 1, verifications: 1 });
  expect(await store.db.select().from(s.verification)).toEqual([
    expect.objectContaining({ id: "fresh" }),
  ]);
  expect(
    await store.db.select().from(s.termsAcceptances).where(eq(s.termsAcceptances.userId, admin.id)),
  ).toHaveLength(1);
});

it("rechecks current admin authority after the domain lock and refuses a closed owner-job operator", async () => {
  for (const [id, role, accessStatus, banned] of [
    ["closed-admin", "admin", "approved", false],
    ["demoted-admin", "user", "approved", false],
    ["revoked-admin", "admin", "revoked", false],
    ["banned-admin", "admin", "approved", true],
  ] as const) {
    await store.db.insert(s.user).values({
      id,
      role,
      accessStatus,
      banned,
      name: id,
      email: `${id}@example.invalid`,
    });
  }
  await store.db.insert(s.accountClosures).values({ userId: "closed-admin" });
  await sessionFor("pending-user");
  const request = await privacy.requestPrivacy({
    data: { kind: "erasure", note: "Review authority fixture" },
  });
  for (const id of [
    "closed-admin",
    "demoted-admin",
    "revoked-admin",
    "banned-admin",
    "missing-admin",
  ]) {
    await expect(
      decidePrivacyRequest(
        store.db,
        { id, role: "admin" },
        {
          id: request.id,
          decision: "approveErasure",
          reason: "Old admin snapshot must not grant authority",
          reviewed: true,
        },
      ),
    ).rejects.toThrow();
  }
  const [unchanged] = await store.db
    .select()
    .from(s.privacyRequests)
    .where(eq(s.privacyRequests.id, request.id));
  expect(unchanged.status).toBe("pending");
  await decidePrivacyRequest(store.db, admin, {
    id: request.id,
    decision: "approveErasure",
    reason: "Current administrator completed fixture review",
    reviewed: true,
  });
  const owner = drizzle(store.inspect, { schema: s });
  await expect(runApprovedErasure(owner, request.id, "closed-admin", true)).rejects.toThrow(
    "current administrator",
  );
  expect(await store.db.select().from(s.user).where(eq(s.user.id, "pending-user"))).toHaveLength(1);
});

it("lets ops disable only the terms gate for RPC and native operations, then restores it", async () => {
  for (const [id, accessStatus] of [
    ["switch-user", "approved"],
    ["switch-pending", "pending"],
  ]) {
    await store.db.insert(s.user).values({
      id,
      accessStatus,
      name: id,
      email: `${id}@example.invalid`,
      emailVerified: true,
    });
    await store.db.insert(s.account).values({
      id: `${id}-account`,
      userId: id,
      providerId: "github",
      accountId: `${id}-provider`,
    });
  }
  await sessionFor("switch-user");
  await expect(ensureSession()).rejects.toThrow("Accept the current terms");
  vi.stubEnv("TERMS_ACCEPTANCE_REQUIRED", "false");
  try {
    await expect(ensureSession()).resolves.toMatchObject({ needsTerms: false });
    const disabledAuth = createAuth({ ...env, TERMS_ACCEPTANCE_REQUIRED: "false" }, store.db);
    await expect(
      disabledAuth.api.updateUser({
        headers: new Headers({ cookie: runtime.cookie }),
        body: { name: "Third Person Secret" },
      }),
    ).resolves.toMatchObject({ status: true });
    await sessionFor("switch-pending");
    await expect(ensureSession()).rejects.toThrow();
  } finally {
    vi.stubEnv("TERMS_ACCEPTANCE_REQUIRED", "true");
  }
  await sessionFor("switch-user");
  await expect(ensureSession()).rejects.toThrow("Accept the current terms");
});

it("protects direct non-account person exports behind current administrator authorization", async () => {
  runtime.cookie = "jii-assets.session_token=forged";
  const [{ id }] = await store.db
    .insert(s.people)
    .values({
      name: "Non-account RPC fixture",
      email: "non-account-rpc@example.invalid",
    })
    .returning();
  await expect(
    downloadReviewedPersonData({ data: { personId: id, verified: true } }),
  ).rejects.toThrow("Unauthorized");
  await sessionFor(admin.id);
  const result = await downloadReviewedPersonData({
    data: { personId: id, verified: true },
  });
  expect(result.person.id).toBe(id);
  expect(result.exclusions).toContain("shared_text_and_external_records_require_manual_review");
});
