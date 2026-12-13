import { eq } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import type { Server } from "node:http";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";

import * as s from "../../../db/schema.ts";
import { testDatabase } from "../../../testing/database.ts";
import { TERMS_VERSION } from "../../identity/core/models/terms-version.ts";

const runtime = vi.hoisted(() => ({
  database: vi.fn(),
  session: vi.fn(),
  headers: new Headers(),
}));
vi.mock("@tanstack/react-start", () => ({
  createServerOnlyFn: (fn: unknown) => fn,
  createServerFn: () => {
    let schema: { parse(value: unknown): unknown } | undefined;
    const builder = {
      validator: (value: typeof schema) => {
        schema = value;
        return builder;
      },
      handler:
        (fn: (context: { data: unknown }) => unknown) => async (options?: { data?: unknown }) =>
          fn({ data: schema ? schema.parse(options?.data) : undefined }),
    };
    return builder;
  },
}));
vi.mock("@tanstack/react-start/server", () => ({
  getRequestHeaders: () => runtime.headers,
  getCookie: () => undefined,
  setResponseHeader: vi.fn(),
}));
vi.mock("../../../db/client.server.ts", () => ({ database: runtime.database }));
vi.mock("../../identity/infrastructure/better-auth/auth.server.ts", () => ({
  auth: () => ({ api: { getSession: runtime.session } }),
}));

import { ensureSession } from "../../identity/presentation/auth.functions.ts";
import { requireSeedManager } from "../application/services/seed-authorization.server.ts";
import { seedWrite } from "../application/services/seed-store.server.ts";
import { seedImportColumns, seedImportTemplate } from "../core/models/import.ts";
import { seedProofLifetime } from "../infrastructure/adapters/openjii-seed-membership.server.ts";
import { commitSeedImport, previewSeedImport } from "./seeds-import.functions.ts";
import {
  getSeedObservationSettings,
  saveSeedObservationType,
} from "./seeds-observations.functions.ts";
import { createSeedGenotype } from "./seeds-registration.functions.ts";
import { getSeedStatusSettings, setSeedDefaultThresholds } from "./seeds-status.functions.ts";
import {
  getSeedCollection,
  getSeedsAvailability,
  requestSeedAuthorization,
} from "./seeds.functions.ts";

let store: Awaited<ReturnType<typeof testDatabase>>;
let upstream: Server;
let subject = "seed-subject";
let role: string | null = "member";
let unavailable = false;
let expired = false;
let sessionCalls = 0;
let roleCalls = 0;
const organizationId = "1beb5413-3b39-4d16-81b9-87ea686dfb45";
const cookie = "better-auth.dev.session_token=seed-membership-fixture";
const organizationGate = JSON.stringify({
  mode: "organization",
  organizationId,
});

beforeAll(async () => {
  store = await testDatabase(4, true);
  runtime.database.mockReturnValue(store);
  await store.db.insert(s.user).values({
    id: "seed-member",
    name: "Member",
    email: "member@example.invalid",
    accessStatus: "pending",
    role: "user",
  });
  await store.db.insert(s.account).values({
    id: "seed-openjii-account",
    userId: "seed-member",
    providerId: "openjii",
    accountId: "seed-subject",
  });
  await store.db.insert(s.session).values({
    id: "seed-session",
    token: "synthetic-membership-token",
    userId: "seed-member",
    authAccountId: "seed-openjii-account",
    expiresAt: new Date(Date.now() + 86400000),
  });
  await store.db
    .insert(s.termsAcceptances)
    .values({ userId: "seed-member", version: TERMS_VERSION });
  runtime.session.mockImplementation(async () => ({
    user: (await store.db.select().from(s.user).where(eq(s.user.id, "seed-member")))[0],
    session: { id: "seed-session" },
  }));
  upstream = createServer((req, res) => {
    res.setHeader("Content-Type", "application/json");
    expect(req.headers.cookie).toBe(cookie);
    if (unavailable) {
      res.statusCode = 503;
      res.end("private-upstream-answer");
      return;
    }
    if (req.url?.startsWith("/get-session")) {
      sessionCalls++;
      res.end(
        expired
          ? "null"
          : JSON.stringify({
              session: {
                userId: subject,
                expiresAt: new Date(Date.now() + 86400000).toISOString(),
              },
              user: {
                id: subject,
                name: "Member",
                email: "remote@example.invalid",
                emailVerified: true,
                registered: false,
              },
            }),
      );
    } else {
      roleCalls++;
      expect(new URL(req.url ?? "", "http://localhost").searchParams.get("organizationId")).toBe(
        organizationId,
      );
      if (!role) {
        res.statusCode = 403;
        res.end(JSON.stringify({ code: "YOU_ARE_NOT_A_MEMBER_OF_THIS_ORGANIZATION" }));
      } else res.end(JSON.stringify({ role }));
    }
  });
  upstream.listen(0, "127.0.0.1");
  await once(upstream, "listening");
  const address = upstream.address();
  if (!address || typeof address === "string") throw new Error("Missing fixture address");
  for (const [key, value] of Object.entries({
    AUTH_PROVIDERS: "openjii",
    OPENJII_AUTH_URL: `http://127.0.0.1:${address.port}`,
    OPENJII_ADMIN_ORG_ID: "1beb5413-3b39-4d16-81b9-87ea686dfb45",
    OPENJII_SESSION_COOKIE: "better-auth.dev.session_token",
    OPENJII_LOGIN_URL: "http://localhost:3000/login",
    SEEDS_PILOT: organizationGate,
  }))
    vi.stubEnv(key, value);
});
beforeEach(async () => {
  subject = "seed-subject";
  role = "member";
  unavailable = false;
  expired = false;
  runtime.headers = new Headers({
    cookie: `jii-assets.session_token=local-only; ${cookie}; other=must-not-forward`,
  });
  vi.stubEnv("SEEDS_PILOT", organizationGate);
  await store.db
    .update(s.user)
    .set({ accessStatus: "pending", banned: false, role: "user" })
    .where(eq(s.user.id, "seed-member"));
});
afterAll(async () => {
  if (upstream) await new Promise<void>((resolve) => upstream.close(() => resolve()));
  vi.unstubAllEnvs();
  await store?.dispose();
});

it.each(["pending", "rejected", "revoked"])(
  "lets a current JII member read and record Seeds with %s Equipment admission, without admitting Equipment",
  async (accessStatus) => {
    await store.db.update(s.user).set({ accessStatus }).where(eq(s.user.id, "seed-member"));
    expect(await getSeedsAvailability()).toBe(true);
    const collection = await getSeedCollection();
    expect(collection).toMatchObject({ name: "JII seed collection" });
    const scoped = await requestSeedAuthorization().read();
    for (const field of ["id", "organizationId", "collectionId", "createdAt"])
      expect(collection).not.toHaveProperty(field);
    expect(JSON.stringify(collection)).not.toContain(organizationId);
    expect(JSON.stringify(collection)).not.toContain(scoped.collectionId);
    const created = await createSeedGenotype({
      data: { requestId: randomUUID(), name: "Scoped member genotype" },
    });
    expect(created.code).toMatch(/^G-/);
    const cells = {
      lot_code: `Org-${accessStatus}-001a`,
      packet_code: `Org-packet-${accessStatus}`,
      unit: "seeds",
      opening_amount: "0",
    };
    const text =
      seedImportTemplate +
      seedImportColumns.map((key) => JSON.stringify(Reflect.get(cells, key) ?? "")).join(",") +
      "\n";
    const preview = await previewSeedImport({ data: { text } });
    expect(preview.rows[0].state).toBe("new");
    const imported = await commitSeedImport({
      data: { text, previewHash: preview.previewHash, requestId: randomUUID() },
    });
    expect(imported.newLots).toBe(1);
    const [fact] = await store.db
      .select()
      .from(s.seedImports)
      .where(eq(s.seedImports.id, imported.importId));
    expect(fact).toMatchObject({
      actorId: "seed-member",
      organizationId,
      collectionId: scoped.collectionId,
    });
    await expect(ensureSession()).rejects.toThrow();
    expect(
      (await store.db.select().from(s.user).where(eq(s.user.id, "seed-member")))[0].accessStatus,
    ).toBe(accessStatus);
  },
);
it("refuses a banned member, missing terms, and missing or expired upstream sessions", async () => {
  await store.db.update(s.user).set({ banned: true }).where(eq(s.user.id, "seed-member"));
  await expect(getSeedCollection()).rejects.toThrow();
  await store.db.update(s.user).set({ banned: false }).where(eq(s.user.id, "seed-member"));
  await store.inspect`delete from terms_acceptances where user_id = 'seed-member'`;
  await expect(getSeedCollection()).rejects.toThrow("Accept the current terms");
  await store.db
    .insert(s.termsAcceptances)
    .values({ userId: "seed-member", version: TERMS_VERSION });
  runtime.headers = new Headers();
  await expect(getSeedCollection()).rejects.toThrow("Sign in to your connected openJII account");
  runtime.headers = new Headers({ cookie });
  expired = true;
  await expect(getSeedCollection()).rejects.toThrow("Sign in to your connected openJII account");
});
it("checks live membership on every request and never grants an outage grace", async () => {
  await getSeedCollection();
  const previousSessions = sessionCalls,
    previousRoles = roleCalls;
  await getSeedCollection();
  expect(sessionCalls).toBe(previousSessions + 1);
  expect(roleCalls).toBe(previousRoles + 1);
  role = null;
  await expect(getSeedCollection()).rejects.toThrow("current JII organization membership");
  role = "member";
  unavailable = true;
  await expect(getSeedCollection()).rejects.toThrow("openJII is unavailable. Please retry Seeds");
});
it.each(["member", "admin", "owner"])(
  "shows Seeds navigation for a live organization %s and rechecks the next request",
  async (memberRole) => {
    role = memberRole;
    const previousSessions = sessionCalls,
      previousRoles = roleCalls;
    expect(await getSeedsAvailability()).toBe(true);
    expect(sessionCalls).toBe(previousSessions + 1);
    expect(roleCalls).toBe(previousRoles + 1);
    role = null;
    expect(await getSeedsAvailability()).toBe(false);
    await expect(getSeedCollection()).rejects.toThrow("current JII organization membership");
  },
);
it("hides Seeds for an approved non-member, even an Equipment administrator", async () => {
  await store.db
    .update(s.user)
    .set({ accessStatus: "approved", role: "admin" })
    .where(eq(s.user.id, "seed-member"));
  role = null;
  expect(await getSeedsAvailability()).toBe(false);
  await expect(getSeedCollection()).rejects.toThrow("current JII organization membership");
});
it("hides navigation on an upstream outage without disrupting the Equipment shell", async () => {
  unavailable = true;
  expect(await getSeedsAvailability()).toBe(false);
  await expect(getSeedCollection()).rejects.toThrow("openJII is unavailable");
});
it.each([
  "missing-cookie",
  "expired",
  "different-subject",
  "unknown-role",
  "banned",
  "missing-terms",
  "provider-disabled",
  "closed-account",
])("hides organization navigation when proof fails: %s", async (failure) => {
  if (failure === "missing-cookie") runtime.headers = new Headers();
  if (failure === "expired") expired = true;
  if (failure === "different-subject") subject = "another-subject";
  if (failure === "unknown-role") role = "custom-role";
  if (failure === "banned")
    await store.db.update(s.user).set({ banned: true }).where(eq(s.user.id, "seed-member"));
  if (failure === "missing-terms")
    await store.inspect`delete from terms_acceptances where user_id = 'seed-member'`;
  if (failure === "provider-disabled") vi.stubEnv("AUTH_PROVIDERS", "github");
  if (failure === "closed-account")
    await store.inspect`insert into account_closures (user_id) values ('seed-member')`;
  try {
    expect(await getSeedsAvailability()).toBe(false);
    await expect(getSeedCollection()).rejects.toThrow();
  } finally {
    if (failure === "missing-terms")
      await store.db
        .insert(s.termsAcceptances)
        .values({ userId: "seed-member", version: TERMS_VERSION });
    if (failure === "provider-disabled") vi.stubEnv("AUTH_PROVIDERS", "openjii");
    if (failure === "closed-account")
      await store.inspect`delete from account_closures where user_id = 'seed-member'`;
  }
});
it("compares the live browser subject before asking for its role and refuses unknown roles", async () => {
  subject = "another-subject";
  const previous = roleCalls;
  await expect(getSeedCollection()).rejects.toThrow("Sign in to your connected openJII account");
  expect(roleCalls).toBe(previous);
  subject = "seed-subject";
  role = "custom-role";
  await expect(getSeedCollection()).rejects.toThrow("openJII is unavailable");
});
it("uses only upstream admin/owner authority for collection settings", async () => {
  await store.db.update(s.user).set({ role: "admin" }).where(eq(s.user.id, "seed-member"));
  const member = await requestSeedAuthorization().read();
  await expect(requireSeedManager(store.db, member)).rejects.toThrow("administrator access");
  await store.db.update(s.user).set({ role: "user" }).where(eq(s.user.id, "seed-member"));
  for (const manager of ["admin", "owner"]) {
    role = manager;
    await expect(
      requireSeedManager(store.db, await requestSeedAuthorization().read()),
    ).resolves.toBeUndefined();
  }
});
it("applies upstream authority to the real collection stock-defaults controls", async () => {
  await store.db.update(s.user).set({ role: "admin" }).where(eq(s.user.id, "seed-member"));
  expect((await getSeedStatusSettings()).canEditDefaults).toBe(false);
  const change = {
    requestId: randomUUID(),
    grams: "1.5",
    seeds: "2",
    reason: "Member-owned threshold review",
  };
  await expect(setSeedDefaultThresholds({ data: change })).rejects.toThrow("administrator");
  await store.db.update(s.user).set({ role: "user" }).where(eq(s.user.id, "seed-member"));
  role = "admin";
  expect((await getSeedStatusSettings()).canEditDefaults).toBe(true);
  await expect(setSeedDefaultThresholds({ data: change })).resolves.toBeDefined();
  expect(await getSeedStatusSettings()).toMatchObject({
    grams: "1.5",
    seeds: "2",
    canEditDefaults: true,
  });
});
it("requires upstream manager authority for observation definitions, including receipt replay", async () => {
  await store.db.update(s.user).set({ role: "admin" }).where(eq(s.user.id, "seed-member"));
  const data = {
    requestId: randomUUID(),
    definition: {
      name: "Membership height",
      valueKind: "number" as const,
      unit: "cm",
      min: null,
      max: null,
    },
  };
  expect(await getSeedObservationSettings()).toEqual({ canEditTypes: false });
  await expect(saveSeedObservationType({ data })).rejects.toThrow("administrator");
  await store.db.update(s.user).set({ role: "user" }).where(eq(s.user.id, "seed-member"));
  role = "admin";
  expect(await getSeedObservationSettings()).toEqual({ canEditTypes: true });
  const saved = await saveSeedObservationType({ data });
  expect(saved.id).toBeDefined();
  role = "member";
  await expect(saveSeedObservationType({ data })).rejects.toThrow("administrator");
  role = "owner";
  await expect(saveSeedObservationType({ data })).resolves.toEqual(saved);
});
it("rechecks closing and proof age under the write lock without another upstream call", async () => {
  const auth = requestSeedAuthorization(),
    scope = await auth.read();
  const calls = sessionCalls + roleCalls,
    work = vi.fn();
  vi.stubEnv("SEEDS_PILOT", '{"mode":"closed"}');
  await expect(
    seedWrite(store.db, { read: async () => scope, recheck: auth.recheck }, work),
  ).rejects.toThrow("Seeds are unavailable");
  vi.stubEnv("SEEDS_PILOT", organizationGate);
  const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now() + seedProofLifetime);
  try {
    await expect(
      seedWrite(store.db, { read: async () => scope, recheck: auth.recheck }, work),
    ).rejects.toThrow("Seed access expired");
  } finally {
    clock.mockRestore();
  }
  expect(work).not.toHaveBeenCalled();
  expect(sessionCalls + roleCalls).toBe(calls);
});
it("keeps the legacy GitHub pilot's Equipment approval requirement", async () => {
  vi.stubEnv("SEEDS_PILOT", JSON.stringify({ organizationId, userIds: ["seed-member"] }));
  await expect(getSeedCollection()).rejects.toThrow();
  await store.db
    .update(s.user)
    .set({ accessStatus: "approved" })
    .where(eq(s.user.id, "seed-member"));
  expect(await getSeedCollection()).toMatchObject({
    name: "JII seed collection",
  });
});

it("refuses both import operations after live membership is removed, with no import effects", async () => {
  const values = {
    lot_code: "Live-proof-001",
    packet_code: "Live-proof-packet-001",
    unit: "grams",
    opening_amount: "1",
  };
  const text =
    seedImportTemplate +
    seedImportColumns.map((key) => JSON.stringify(Reflect.get(values, key) ?? "")).join(",") +
    "\n";
  const preview = await previewSeedImport({ data: { text } });
  const before = await store.db.select().from(s.seedImports);
  role = null;
  await expect(previewSeedImport({ data: { text } })).rejects.toThrow(
    "current JII organization membership",
  );
  await expect(
    commitSeedImport({
      data: { text, previewHash: preview.previewHash, requestId: randomUUID() },
    }),
  ).rejects.toThrow("current JII organization membership");
  expect(await store.db.select().from(s.seedImports)).toEqual(before);
  expect(
    await store.db.select().from(s.seedLots).where(eq(s.seedLots.code, values.lot_code)),
  ).toHaveLength(0);
});
