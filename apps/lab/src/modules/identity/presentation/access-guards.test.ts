import { setResponseHeader } from "@tanstack/react-start/server";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, expect, it, vi } from "vitest";

import type * as ClientModule from "../../../db/client.server.ts";
import * as s from "../../../db/schema.ts";
import { testDatabase } from "../../../testing/database.ts";
import { connectOpenjii, startOpenjiiMembership } from "../../../testing/openjii-membership.ts";
import { bootstrapAccess } from "../application/use-cases/bootstrap-access/bootstrap-access.server.ts";
import { decideAccess } from "../application/use-cases/decide-access/decide-access.server.ts";
import { submitAccessRequest } from "../application/use-cases/submit-access-request/submit-access-request.server.ts";
import { TERMS_VERSION } from "../core/models/terms-version.ts";
import { takeObservedAdministrationRefusals } from "../infrastructure/better-auth/admin-membership.server.ts";
import type * as AuthModule from "../infrastructure/better-auth/auth.server.ts";
import { createAuth } from "../infrastructure/better-auth/auth.server.ts";

// Exercise the real handler and shared auth bodies without the Start compiler/HTTP transport.
const runtime = vi.hoisted(() => ({
  cookie: "",
  auth: vi.fn(),
  database: vi.fn(),
}));
vi.mock("@tanstack/react-start", () => ({
  createServerOnlyFn: <T>(fn: T) => fn,
  createServerFn: () => {
    let schema: { parse: (data: unknown) => unknown } | ((data: unknown) => unknown) | undefined;
    const builder = {
      validator: (input: typeof schema) => {
        schema = input;
        return builder;
      },
      handler:
        (handler: (context: { data: unknown }) => unknown) =>
        async (options?: { data?: unknown }) =>
          handler({
            data: schema
              ? typeof schema === "function"
                ? schema(options?.data)
                : schema.parse(options?.data)
              : undefined,
          }),
    };
    return builder;
  },
}));
vi.mock("@tanstack/react-start/server", () => ({
  getRequestHeaders: () => new Headers({ cookie: runtime.cookie }),
  setResponseHeader: vi.fn(),
}));
vi.mock("../infrastructure/better-auth/auth.server.ts", async (original) => ({
  ...(await original<typeof AuthModule>()),
  auth: runtime.auth,
}));
vi.mock("../../../db/client.server.ts", async (original) => ({
  ...(await original<typeof ClientModule>()),
  database: runtime.database,
}));

import * as csv from "../../equipment/presentation/csv.functions.ts";
import { downloadLoanDays } from "../../equipment/presentation/loan-days.functions.ts";
import * as register from "../../equipment/presentation/register.functions.ts";
import * as requests from "../../equipment/presentation/requests.functions.ts";
import * as search from "../../equipment/presentation/search.functions.ts";
import * as notifications from "../../notifications/presentation/notifications.functions.ts";
import * as harvests from "../../seeds/presentation/seeds-harvest.functions.ts";
import * as sowingLists from "../../seeds/presentation/seeds-sowing-list.functions.ts";
import * as trialExports from "../../seeds/presentation/seeds-trial-export.functions.ts";
import * as seedTrials from "../../seeds/presentation/seeds-trials.functions.ts";
import * as telemetry from "../../telemetry/presentation/telemetry.functions.ts";
import * as access from "./access.functions.ts";
import * as authFunctions from "./auth.functions.ts";
import * as users from "./users.functions.ts";

let store: Awaited<ReturnType<typeof testDatabase>>;
let auth: ReturnType<typeof createAuth>;
let openjii: Awaited<ReturnType<typeof startOpenjiiMembership>>;
let adminOpenjii: ReturnType<typeof openjii.session>;
const environment: Record<string, string> = {
  BETTER_AUTH_SECRET: "access-boundary-fixture-7adab2df94a74115b8d2068b",
  BETTER_AUTH_URL: "http://localhost:3100",
  AUTH_PROVIDERS: "github,openjii",
  AUTH_GITHUB_CLIENT_ID: "fixture",
  AUTH_GITHUB_CLIENT_SECRET: "fixture",
  AUTH_GITHUB_ALLOWED_IDS: "90000101",
};
beforeAll(async () => {
  store = await testDatabase(5, true);
  openjii = await startOpenjiiMembership();
  Object.assign(environment, openjii.environment);
  auth = createAuth(environment, store.db);
  runtime.auth.mockReturnValue(auth);
  runtime.database.mockReturnValue(store);
  for (const [key, value] of Object.entries(openjii.environment)) vi.stubEnv(key, value);
  vi.stubEnv("AUTH_PROVIDERS", "github,openjii");
  vi.stubEnv("AUTH_GITHUB_CLIENT_ID", "fixture");
  vi.stubEnv("AUTH_GITHUB_CLIENT_SECRET", "fixture");
  vi.stubEnv("AUTH_GITHUB_ALLOWED_IDS", "90000101");
  vi.stubEnv("BETTER_AUTH_URL", environment.BETTER_AUTH_URL);
  // Keep the Seeds gate open so shared denial checks exercise authentication.
  vi.stubEnv(
    "SEEDS_PILOT",
    JSON.stringify({
      organizationId: "1beb5413-3b39-4d16-81b9-87ea686dfb45",
      userIds: ["member"],
    }),
  );
  for (const [id, role, status] of [
    ["admin", "admin", "approved"],
    ["pending", "user", "pending"],
    ["member", "user", "approved"],
    ["rejected", "user", "pending"],
    ["offboard", "admin", "approved"],
  ]) {
    await store.db.insert(s.user).values({
      id,
      role,
      accessStatus: status,
      name: `Fixture ${id}`,
      email: `${id}@example.invalid`,
      emailVerified: true,
    });
    await store.db.insert(s.termsAcceptances).values({ userId: id, version: TERMS_VERSION });
    await store.db.insert(s.account).values({
      id: `${id}-account`,
      userId: id,
      providerId: "github",
      accountId: id === "admin" ? "90000101" : id,
    });
  }
  const { subject } = await connectOpenjii(store.db, "admin", "admin-account");
  adminOpenjii = openjii.session(subject);
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await openjii?.close();
  await store?.dispose();
});
// The "admin" fixture connected openJII and sends its session cookie.
async function sessionFor(userId: string) {
  const context = await auth.$context;
  const session = await context.internalAdapter.createSession(
    userId,
    false,
    userId === "admin" ? { authAccountId: "admin-account" } : undefined,
  );
  if (!session) throw new Error("No fixture session");
  const { makeSignature } = await import("better-auth/crypto");
  runtime.cookie = [
    `jii-assets.session_token=${encodeURIComponent(`${session.token}.${await makeSignature(session.token, environment.BETTER_AUTH_SECRET)}`)}`,
    ...(userId === "admin" ? [adminOpenjii.cookie] : []),
  ].join("; ");
  return runtime.cookie;
}
const uuid = "00000000-0000-4000-8000-000000000001";
const seedTrialCalls = () => [
  () =>
    trialExports.prepareSeedTrialCsv({
      data: { requestId: uuid, trialId: uuid },
    }),
  () =>
    harvests.recordSeedHarvest({
      data: {
        requestId: uuid,
        sourceSowingId: uuid,
        occurredOn: "2026-11-13",
        stockUnit: "seeds",
        amount: null,
      },
    }),
  () =>
    harvests.recordSeedCross({
      data: {
        requestId: uuid,
        maternalLotId: null,
        paternalLotId: null,
        occurredOn: "2026-11-13",
        stockUnit: "seeds",
        amount: null,
      },
    }),
  () => harvests.getSeedLotGenealogy({ data: { lotId: uuid } }),
  () => harvests.getSeedTrialHarvests({ data: { trialId: uuid } }),
  () => harvests.getSeedParentLots(),
  () =>
    sowingLists.previewSeedSowingList({
      data: {
        trialId: uuid,
        sownOn: "2026-11-13",
        csv: "plot_identifier,replicate,lot_code,amount\n001,01,L-1,1",
      },
    }),
  () =>
    sowingLists.confirmSeedSowingList({
      data: {
        trialId: uuid,
        sownOn: "2026-11-13",
        csv: "plot_identifier,replicate,lot_code,amount\n001,01,L-1,1",
      },
    }),
  () => seedTrials.getSeedTrials(),
  () => seedTrials.getSeedSowingPackets(),
  () => seedTrials.getSeedTrial({ data: { trialId: uuid } }),
  () => seedTrials.getSeedLotTrials({ data: { lotId: uuid } }),
  () =>
    seedTrials.createSeedTrial({
      data: {
        requestId: uuid,
        name: "Trial",
        season: "Spring",
        site: "Lab",
        experimentReference: null,
      },
    }),
  () =>
    seedTrials.updateSeedTrial({
      data: {
        requestId: uuid,
        trialId: uuid,
        name: "Trial",
        season: "Spring",
        site: "Lab",
        experimentReference: null,
      },
    }),
  () =>
    seedTrials.saveSeedSowingDraft({
      data: {
        requestId: uuid,
        trialId: uuid,
        draftId: null,
        version: null,
        identifier: "001",
        replicate: "01",
        packetId: uuid,
        unit: "seeds",
        amount: "1",
        sownOn: "2027-03-01",
      },
    }),
  () =>
    seedTrials.removeSeedSowingDraft({
      data: { requestId: uuid, trialId: uuid, draftId: uuid, version: uuid },
    }),
  () =>
    seedTrials.confirmSeedSowings({
      data: {
        requestId: uuid,
        trialId: uuid,
        drafts: [{ draftId: uuid, version: uuid }],
      },
    }),
  () =>
    seedTrials.cancelSeedSowing({
      data: {
        requestId: uuid,
        sowingId: uuid,
        returnedAmount: "0",
        reason: "Cancelled",
      },
    }),
];
const privateCalls = () => [
  ...seedTrialCalls(),
  () => downloadLoanDays({ data: { start: "2028-03-01", end: "2028-03-10" } }),
  () => notifications.getNotificationSettings(),
  () => notifications.getEmailPreference(),
  () => notifications.updateEmailPreference({ data: { enabled: true } }),
  () =>
    notifications.updateNotificationSettings({
      data: { channel: "email", enabled: true, events: ["access_requested"] },
    }),
  () => notifications.testNotification({ data: { channel: "email" } }),
  () => authFunctions.ensureSession(),
  () => authFunctions.ensureAdmin(),
  () => register.getRegister(),
  () => register.getTimeline({ data: { tag: "AMB-0001" } }),
  () => register.runWorkflow({ data: { action: "return", tags: ["AMB-0001"] } }),
  () => requests.getRequestBoard(),
  () =>
    requests.getCapacity({
      data: {
        typeId: uuid,
        startsAt: "2026-10-30T00:00:00Z",
        endsAt: "2026-10-31T00:00:00Z",
      },
    }),
  () => requests.runRequest({ data: { action: "cancelReservation", id: uuid } }),
  () => telemetry.getTelemetryAvailability(),
  () => telemetry.getUnregistered(),
  () => telemetry.getSyncRuns(),
  () => telemetry.syncNow(),
  () => telemetry.registerCandidates({ data: { ids: [uuid] } }),
  () => telemetry.dismissCandidates({ data: { ids: [uuid] } }),
  () =>
    telemetry.acceptTelemetryKit({
      data: { tag: "AMB-0001", observedAt: "2026-10-30T00:00:00Z" },
    }),
  () =>
    csv.downloadCsv({
      data: {
        q: "",
        type: "",
        status: "",
        holder: "",
        project: "",
        location: "",
        attention: false,
      },
    }),
  () => csv.importCsv({ data: { text: "", format: "single" } }),
  () => csv.labelOrigin(),
  () => search.getGlobalSearch({ data: { query: "AMB" } }),
  () => users.listUsers({ data: { offset: 0, search: "" } }),
  () => users.manageUser({ data: { action: "unbanUser", userId: "admin" } }),
  () =>
    access.reviewAccess({
      data: {
        userId: "pending",
        decision: "approve",
        reason: "Self promotion",
      },
    }),
];
it("denies every register handler while pending, including direct calls without a route guard", async () => {
  await sessionFor("pending");
  for (const call of privateCalls()) await expect(call()).rejects.toThrow("approval");
  await expect(
    auth.api.listUsers({
      headers: new Headers({ cookie: runtime.cookie }),
      query: {},
    }),
  ).rejects.toThrow("approval");
  const request = {
    name: "Researcher",
    organisation: "JII",
    reason: "Instrument custody",
  };
  await store.db.insert(s.notificationSettings).values([
    { channel: "email", enabled: true, events: ["access_requested"] },
    { channel: "slack", enabled: true, events: ["access_requested"] },
  ]);
  await access.requestAccess({ data: request });
  const outbox = await store.db.select().from(s.notificationOutbox);
  expect(outbox).toHaveLength(3);
  for (const row of outbox) {
    expect(Object.keys(row.message).sort()).toEqual(["event", "reference"]);
    expect(row.message.event).toBe("access_requested");
    expect(JSON.stringify(row.message)).not.toContain("Researcher");
    expect(JSON.stringify(row.message)).not.toContain("custody");
  }
  expect(await access.getOwnAccessRequest()).toMatchObject({
    ...request,
    userId: "pending",
  });
  await expect(access.requestAccess({ data: request })).rejects.toThrow("already");
  expect(
    await store.db.select().from(s.accessRequests).where(eq(s.accessRequests.userId, "pending")),
  ).toHaveLength(1);
});
it("approves a member with an audited reason, rotates sessions, and permits the register read after sign-in", async () => {
  await decideAccess(store.db, "admin", {
    userId: "pending",
    decision: "approve",
    reason: "JII equipment operator",
  });
  expect(await authFunctions.getSession()).toBeNull();
  await sessionFor("pending");
  expect((await register.getRegister()).people).toEqual([]);
  const [event] = await store.db
    .select()
    .from(s.events)
    .where(eq(s.events.kind, "access_approved"));
  expect(event).toMatchObject({
    actor: "admin",
    payload: {
      userId: "pending",
      reason: "JII equipment operator",
      previousStatus: "pending",
    },
  });
});
it("rejection allows no resubmission even across concurrent calls, and no native privilege change", async () => {
  await sessionFor("rejected");
  const results = await Promise.allSettled(
    [1, 2].map(() =>
      submitAccessRequest(store.db, "rejected", {
        name: "Outsider",
        organisation: "Other",
        reason: "Access",
      }),
    ),
  );
  expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
  await decideAccess(store.db, "admin", {
    userId: "rejected",
    decision: "reject",
    reason: "No shared equipment work",
  });
  await sessionFor("rejected");
  for (const call of privateCalls()) await expect(call()).rejects.toThrow("approval");
  await expect(
    access.requestAccess({
      data: { name: "Retry", organisation: "Other", reason: "Again" },
    }),
  ).rejects.toThrow("cannot submit");
  await expect(
    auth.api.setRole({
      headers: new Headers({ cookie: runtime.cookie }),
      body: { userId: "rejected", role: "admin" },
    }),
  ).rejects.toThrow("approval");
});
it("revocation invalidates every existing session on the next request and retains the block after another sign-in", async () => {
  await sessionFor("offboard");
  await decideAccess(store.db, "admin", {
    userId: "offboard",
    decision: "revoke",
    reason: "Left the institute",
  });
  expect(await authFunctions.getSession()).toBeNull();
  for (const call of privateCalls()) await expect(call()).rejects.toThrow("Unauthorized");
  await sessionFor("offboard");
  for (const call of privateCalls()) await expect(call()).rejects.toThrow("approval");
  await expect(
    auth.api.listUsers({
      headers: new Headers({ cookie: runtime.cookie }),
      query: {},
    }),
  ).rejects.toThrow("approval");
});
it("ordinary members read the register but cannot approve themselves, manage users or invoke native administration", async () => {
  await sessionFor("member");
  await expect(
    downloadLoanDays({ data: { start: "2028-03-01", end: "2028-03-10" } }),
  ).rejects.toThrow("admin");
  expect((await register.getRegister()).assets).toEqual([]);
  await expect(
    access.reviewAccess({
      data: { userId: "rejected", decision: "approve", reason: "Unauthorized" },
    }),
  ).rejects.toThrow("admin");
  await expect(
    decideAccess(store.db, "member", {
      userId: "rejected",
      decision: "approve",
      reason: "Unauthorized",
    }),
  ).rejects.toThrow("admin");
  await expect(
    users.manageUser({
      data: { action: "setRole", userId: "member", role: "admin" },
    }),
  ).rejects.toThrow("admin");
  await expect(
    auth.api.listUsers({
      headers: new Headers({ cookie: runtime.cookie }),
      query: {},
    }),
  ).rejects.toThrow();
  await expect(
    decideAccess(store.db, "admin", {
      userId: "admin",
      decision: "revoke",
      reason: "Self revoke",
    }),
  ).rejects.toThrow("another administrator");
});

it.each(["accessStatus", "accessBackfillPending"])(
  "rejects native admin updates to %s that would bypass the membership decision",
  async (field) => {
    await sessionFor("admin");
    await expect(
      auth.api.adminUpdateUser({
        headers: new Headers({ cookie: runtime.cookie }),
        body: {
          userId: "rejected",
          data: { [field]: field === "accessStatus" ? "approved" : true },
        },
      }),
    ).rejects.toThrow("membership decision");
    const [target] = await store.db.select().from(s.user).where(eq(s.user.id, "rejected"));
    expect(target.accessStatus).toBe("rejected");
  },
);

it("upgrades only current preapproved identities, keeping removed IDs and changed orgs pending", async () => {
  const { readFile } = await import("node:fs/promises");
  const upgrade = await testDatabase();
  try {
    await upgrade.client`DROP TABLE access_requests`;
    await upgrade.client`ALTER TABLE "user" DROP COLUMN access_status, DROP COLUMN access_backfill_pending`;
    await upgrade.client`INSERT INTO "user" (id, name, email, email_verified, role, admitted_org_id) VALUES ('removed-admin', 'Removed admin', 'removed@example.invalid', true, 'admin', null), ('fixture', 'Fixture member', 'fixture@example.invalid', true, 'user', null), ('old-org', 'Old org', 'org@example.invalid', true, 'user', 'institute'), ('changed-org', 'Changed org', 'changed@example.invalid', true, 'admin', 'old-institute'), ('ambiguous', 'Ambiguous', 'ambiguous@example.invalid', true, 'user', null), ('system:seed', 'Seed actor', 'seed@example.invalid', false, 'user', null)`;
    await upgrade.client`INSERT INTO account (id, user_id, provider_id, account_id) VALUES ('removed-github', 'removed-admin', 'github', '90000009'), ('fixture-github', 'fixture', 'github', '90000101'), ('old-openjii', 'old-org', 'openjii', 'old-openjii-subject'), ('changed-openjii', 'changed-org', 'openjii', 'changed-openjii-subject'), ('ambiguous-one', 'ambiguous', 'github', '123'), ('ambiguous-two', 'ambiguous', 'openjii', 'ambiguous-subject')`;
    const migration = await readFile("drizzle/0005_lyrical_onslaught.sql", "utf8");
    for (const statement of migration.split("--> statement-breakpoint"))
      if (statement.trim()) await upgrade.client.unsafe(statement);
    const before = await upgrade.db.select().from(s.user);
    expect(
      before.every((user) => user.accessStatus === "pending" && user.accessBackfillPending),
    ).toBe(true);
    const policy = {
      ...environment,
      AUTH_PROVIDERS: "github,openjii",
      AUTH_GITHUB_BOOTSTRAP_ADMIN_IDS: "90000101",
      OPENJII_SESSION_COOKIE: "__Secure-better-auth.prod.session_token",
      OPENJII_LOGIN_URL: "https://app.example.invalid/login",
      OPENJII_AUTH_URL: "https://api.example.invalid/api/v1/auth",
      OPENJII_REQUIRED_ORG_ID: "institute",
    };
    expect(await bootstrapAccess(upgrade.db, policy)).toBe(6);
    const rows = await upgrade.db.select().from(s.user);
    expect(Object.fromEntries(rows.map((row) => [row.id, row.accessStatus]))).toEqual({
      "removed-admin": "pending",
      fixture: "approved",
      "old-org": "approved",
      "changed-org": "pending",
      ambiguous: "pending",
      "system:seed": "pending",
    });
    expect(rows.find((row) => row.id === "fixture")?.role).toBe("user");
    expect(rows.find((row) => row.id === "removed-admin")?.role).toBe("admin");
    expect(rows.every((user) => !user.accessBackfillPending)).toBe(true);
    expect(await bootstrapAccess(upgrade.db, policy)).toBe(0);
    expect(
      await upgrade.db.select().from(s.events).where(eq(s.events.kind, "access_migrated")),
    ).toHaveLength(6);
    const upgradedAuth = createAuth(policy, upgrade.db);
    const context = await upgradedAuth.$context;
    const session = await context.internalAdapter.createSession("removed-admin");
    if (!session) throw new Error("Expected fixture session");
    const { makeSignature } = await import("better-auth/crypto");
    const cookie = `jii-assets.session_token=${encodeURIComponent(`${session.token}.${await makeSignature(session.token, environment.BETTER_AUTH_SECRET)}`)}`;
    expect(
      (await upgradedAuth.api.getSession({ headers: new Headers({ cookie }) }))?.user.accessStatus,
    ).toBe("pending");
    await expect(
      upgradedAuth.api.listUsers({
        headers: new Headers({ cookie }),
        query: {},
      }),
    ).rejects.toThrow("approval");
  } finally {
    await upgrade.dispose();
  }
});

it("does not approve legacy empty-org identities or absent policy, and never revisits a saved revocation", async () => {
  for (const id of ["legacy-openjii", "legacy-no-policy", "legacy-revoked"]) {
    await store.db.insert(s.user).values({
      id,
      name: id,
      email: `${id}@example.invalid`,
      emailVerified: true,
      accessBackfillPending: true,
      accessStatus: id === "legacy-revoked" ? "revoked" : "pending",
    });
    await store.db
      .insert(s.account)
      .values({ id, userId: id, providerId: "openjii", accountId: id });
  }
  await bootstrapAccess(store.db, {});
  const missing = await store.db.select().from(s.user).where(eq(s.user.id, "legacy-no-policy"));
  expect(missing[0]).toMatchObject({
    accessStatus: "pending",
    accessBackfillPending: false,
  });
  await store.db
    .update(s.user)
    .set({ accessBackfillPending: true })
    .where(eq(s.user.id, "legacy-openjii"));
  await bootstrapAccess(store.db, {
    ...environment,
    AUTH_PROVIDERS: "openjii",
    OPENJII_AUTH_URL: "https://api.example.invalid/api/v1/auth",
    OPENJII_SESSION_COOKIE: "__Secure-better-auth.prod.session_token",
    OPENJII_LOGIN_URL: "https://app.example.invalid/login",
    OPENJII_REQUIRED_ORG_ID: "",
  });
  const legacy = await store.db.select().from(s.user).where(eq(s.user.id, "legacy-openjii"));
  expect(legacy[0]).toMatchObject({
    accessStatus: "pending",
    accessBackfillPending: false,
  });
  expect(
    (await store.db.select().from(s.user).where(eq(s.user.id, "legacy-revoked")))[0].accessStatus,
  ).toBe("revoked");
});

it("permits the audited CSV handler only for approved administrators and prevents caching", async () => {
  await sessionFor("admin");
  vi.mocked(setResponseHeader).mockClear();
  expect(
    await downloadLoanDays({
      data: { start: "2028-03-01", end: "2028-03-10" },
    }),
  ).toBe("project,instrument_type,units,loans,loan_days\n");
  expect(setResponseHeader).toHaveBeenCalledWith("Cache-Control", "no-store");
  const events = await store.db
    .select()
    .from(s.events)
    .where(eq(s.events.kind, "loan_days_exported"));
  expect(events).toHaveLength(1);
  expect(events[0]).toMatchObject({
    actor: "admin",
    payload: { start: "2028-03-01", end: "2028-03-10", timezone: "UTC" },
  });
});

it("protects every trial RPC with the closed pilot gate, without an administrator bypass", async () => {
  vi.stubEnv("SEEDS_PILOT", "");
  await sessionFor("admin");
  for (const call of seedTrialCalls())
    await expect(call()).rejects.toThrow("Seeds are unavailable");
  vi.stubEnv(
    "SEEDS_PILOT",
    JSON.stringify({
      organizationId: "1beb5413-3b39-4d16-81b9-87ea686dfb45",
      userIds: ["member"],
    }),
  );
  await expect(seedTrials.getSeedTrials()).rejects.toThrow("Seeds are unavailable");
  await sessionFor("member");
  const created = await seedTrials.createSeedTrial({
    data: {
      requestId: crypto.randomUUID(),
      name: "Pilot trial",
      season: "Spring",
      site: "Lab",
      experimentReference: null,
    },
  });
  expect(await seedTrials.getSeedTrial({ data: created })).toMatchObject({
    name: "Pilot trial",
    code: "T-000001",
  });
  expect(await seedTrials.getSeedTrials()).toHaveLength(1);
  expect(setResponseHeader).toHaveBeenCalledWith("Cache-Control", "no-store");
  await expect(
    seedTrials.createSeedTrial({
      data: {
        requestId: crypto.randomUUID(),
        name: "Forged",
        season: "Spring",
        site: "Lab",
        experimentReference: null,
        collectionId: uuid,
      },
    }),
  ).rejects.toThrow("Check the trial fields");
  vi.stubEnv("SEEDS_PILOT", "");
  await expect(seedTrials.getSeedTrials()).rejects.toThrow("Seeds are unavailable");
});

it("projects trial RPC results without internal actor or tenant identifiers at any depth", async () => {
  vi.stubEnv(
    "SEEDS_PILOT",
    JSON.stringify({
      organizationId: "1beb5413-3b39-4d16-81b9-87ea686dfb45",
      userIds: ["member"],
    }),
  );
  await sessionFor("member");
  const { trialId } = await seedTrials.createSeedTrial({
    data: {
      requestId: crypto.randomUUID(),
      name: "Projection trial",
      season: "Spring",
      site: "Lab",
      experimentReference: "experiment:opaque",
    },
  });
  const empty = await seedTrials.getSeedTrial({ data: { trialId } });
  const [collection] = await store.db.select().from(s.seedCollections);
  const scope = {
    organizationId: collection.organizationId,
    collectionId: collection.id,
    actorId: "member",
  };
  const [lot] = await store.db
    .insert(s.seedLots)
    .values({ ...scope, code: "Projection-L" })
    .returning();
  const [packet] = await store.db
    .insert(s.seedPackets)
    .values({
      ...scope,
      code: "Projection-P",
      labelCode: "S12345678",
      lotId: lot.id,
      stockUnit: "seeds",
      balance: "100",
    })
    .returning();
  const drafts = [];
  for (const identifier of ["001", "002", "003"]) {
    drafts.push(
      await seedTrials.saveSeedSowingDraft({
        data: {
          requestId: crypto.randomUUID(),
          trialId,
          identifier,
          replicate: "01",
          packetId: packet.id,
          unit: "seeds",
          amount: "10",
          sownOn: "2026-11-13",
          draftId: null,
          version: null,
        },
      }),
    );
  }
  const confirmed = await seedTrials.confirmSeedSowings({
    data: {
      requestId: crypto.randomUUID(),
      trialId,
      drafts: drafts
        .slice(0, 2)
        .map((draft) => ({ draftId: draft.draftId, version: draft.version })),
    },
  });
  await seedTrials.cancelSeedSowing({
    data: {
      requestId: crypto.randomUUID(),
      sowingId: confirmed.sowingIds[0],
      returnedAmount: "2",
      reason: "Unused seed returned",
    },
  });
  const list = await seedTrials.getSeedTrials();
  const detail = await seedTrials.getSeedTrial({ data: { trialId } });
  expect(empty.plots).toHaveLength(0);
  expect(list.some((trial) => trial.id === trialId)).toBe(true);
  expect(detail.plots).toHaveLength(3);
  expect(detail.drafts).toHaveLength(1);
  expect(detail.sowings).toHaveLength(2);
  expect(detail.sowings.filter((row) => row.cancellation)).toHaveLength(1);
  expect(detail.sowings.filter((row) => row.cancellation === null)).toHaveLength(1);
  function assertPublic(value: unknown, path = "result") {
    if (!value || typeof value !== "object") return;
    for (const [key, child] of Object.entries(value)) {
      expect(["actorId", "organizationId", "collectionId"], `${path}.${key}`).not.toContain(key);
      assertPublic(child, `${path}.${key}`);
    }
  }
  const createdHarvest = await harvests.recordSeedHarvest({
    data: {
      requestId: crypto.randomUUID(),
      sourceSowingId: confirmed.sowingIds[1],
      occurredOn: "2026-11-13",
      stockUnit: "seeds",
      amount: null,
    },
  });
  const genealogy = await harvests.getSeedLotGenealogy({
    data: { lotId: createdHarvest.lotId },
  });
  const trialHarvests = await harvests.getSeedTrialHarvests({
    data: { trialId },
  });
  vi.mocked(setResponseHeader).mockClear();
  const csv = await trialExports.prepareSeedTrialCsv({
    data: { requestId: crypto.randomUUID(), trialId },
  });
  expect(csv.filename).toBe("seed-trial-facts.csv");
  expect(setResponseHeader).toHaveBeenCalledWith("Cache-Control", "no-store");

  expect(genealogy.parents).toHaveLength(1);
  expect(trialHarvests).toHaveLength(1);
  for (const result of [
    list,
    empty,
    detail,
    genealogy,
    trialHarvests,
    await harvests.getSeedParentLots(),
  ])
    assertPublic(result);
});

it("refuses administration without live JII membership while ordinary use, role and approval stay", async () => {
  await store.db.insert(s.user).values({
    id: "github-admin",
    role: "admin",
    accessStatus: "approved",
    name: "Fixture GitHub admin",
    email: "github-admin@example.invalid",
    emailVerified: true,
  });
  await store.db
    .insert(s.termsAcceptances)
    .values({ userId: "github-admin", version: TERMS_VERSION });
  await store.db.insert(s.account).values({
    id: "github-admin-account",
    userId: "github-admin",
    providerId: "github",
    accountId: "4242",
  });
  takeObservedAdministrationRefusals();
  const administration = [
    () => users.listUsers({ data: {} }),
    () =>
      access.reviewAccess({
        data: { userId: "rejected", decision: "approve", reason: "Fixture" },
      }),
    () => downloadLoanDays({ data: { start: "2028-03-01", end: "2028-03-10" } }),
    () =>
      register.runWorkflow({
        data: {
          action: "createLocation",
          name: "Refused",
          address: "Nowhere",
          kind: "storage",
        },
      }),
    () => telemetry.getSyncRuns(),
  ];
  await sessionFor("github-admin");
  for (const call of administration)
    await expect(call()).rejects.toThrow("connected openJII account");
  expect((await register.getRegister()).assets).toBeDefined();
  expect((await authFunctions.ensureSession()).user.role).toBe("user");
  expect((await authFunctions.getSession())?.user).toMatchObject({
    role: "admin",
    accessStatus: "approved",
  });

  await sessionFor("admin");
  expect((await authFunctions.ensureAdmin()).user.role).toBe("admin");
  adminOpenjii.setRole(null);
  for (const call of administration)
    await expect(call()).rejects.toThrow("current JII organization membership");
  adminOpenjii.setRole("owner");
  expect((await users.listUsers({ data: {} })).users.length).toBeGreaterThan(0);
  openjii.state.unavailable = true;
  try {
    for (const call of administration)
      await expect(call()).rejects.toThrow("administration is paused");
    expect((await register.getRegister()).assets).toBeDefined();
  } finally {
    openjii.state.unavailable = false;
    adminOpenjii.setRole("member");
  }
  // Two distinct administrators were refused; the summary holds only a count.
  expect(takeObservedAdministrationRefusals()).toBe(2);
  expect(takeObservedAdministrationRefusals()).toBe(0);
  const saved = await store.db.select().from(s.user).where(eq(s.user.id, "admin"));
  expect(saved[0]).toMatchObject({ role: "admin", accessStatus: "approved" });
});

it.each(["false", "true"])(
  "keeps administration for proposal access only with live membership when OPEN_ACCESS=%s",
  async (open) => {
    vi.stubEnv("OPEN_ACCESS", open);
    try {
      await sessionFor("admin");
      expect((await authFunctions.ensureOpenSessionWithAdministration()).user.role).toBe("admin");
      expect((await authFunctions.ensureOpenSession()).user.role).toBe("user");
      adminOpenjii.setRole(null);
      expect((await authFunctions.ensureOpenSessionWithAdministration()).user.role).toBe("user");
    } finally {
      adminOpenjii.setRole("member");
      vi.stubEnv("OPEN_ACCESS", "false");
    }
  },
);
