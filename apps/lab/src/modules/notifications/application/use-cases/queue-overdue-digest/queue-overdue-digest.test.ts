import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import * as s from "../../../../../db/schema.ts";
import { testDatabase } from "../../../../../testing/database.ts";
import { maintainProposals } from "../../../../equipment/application/use-cases/maintain-proposals/maintain-proposals.server.ts";
import { configuredDelivery } from "../../../infrastructure/adapters/notification-delivery.server.ts";
import { deliverOutbox } from "../deliver-outbox/deliver-outbox.server.ts";

let store: Awaited<ReturnType<typeof testDatabase>>;
let allocationId: string;
const monday = new Date("2030-01-07T00:01:00Z");
const env = {
  AUTH_PROVIDERS: "github",
  AUTH_GITHUB_CLIENT_ID: "fixture",
  AUTH_GITHUB_CLIENT_SECRET: "fixture",
  NOTIFICATIONS_EMAIL_ADAPTER: "console",
  BETTER_AUTH_URL: "https://localhost:3100",
};
beforeEach(async () => {
  store = await testDatabase();
  await store.db.insert(s.user).values([
    {
      id: "admin",
      role: "admin",
      name: "Admin",
      email: "admin@example.invalid",
      emailVerified: true,
      accessStatus: "approved",
    },
    {
      id: "borrower",
      role: "user",
      name: "Borrower",
      email: "borrower@example.invalid",
      emailVerified: true,
      accessStatus: "approved",
    },
    {
      id: "unverified",
      role: "admin",
      name: "Unverified",
      email: "unverified@example.invalid",
      emailVerified: false,
      accessStatus: "approved",
    },
    {
      id: "revoked",
      role: "admin",
      name: "Revoked",
      email: "revoked@example.invalid",
      emailVerified: true,
      accessStatus: "revoked",
    },
  ]);
  await store.db.insert(s.account).values({
    id: "admin-account",
    providerId: "github",
    accountId: "123",
    userId: "admin",
  });
  const [person] = await store.db
    .insert(s.people)
    .values({
      name: "Borrower <script>",
      email: "borrower@example.invalid",
      userId: "borrower",
    })
    .returning();
  const [place] = await store.db
    .insert(s.locations)
    .values({ name: "Lab", address: "PRIVATE ADDRESS", kind: "storage" })
    .returning();
  const [type] = await store.db
    .insert(s.assetTypes)
    .values({ key: "digest", name: "Instrument & sensor", labelPrefix: "DIG" })
    .returning();
  const [asset] = await store.db
    .insert(s.assets)
    .values({ assetTag: "DIG-001", typeId: type.id, serialNumber: "fixture" })
    .returning();
  const [allocation] = await store.db
    .insert(s.allocations)
    .values({
      assetId: asset.id,
      personId: person.id,
      locationId: place.id,
      startsAt: new Date("2020-01-01Z"),
      expectedEndAt: new Date("2020-01-02Z"),
      createdBy: "admin",
    })
    .returning();
  allocationId = allocation.id;
  await store.db.insert(s.notificationSettings).values(
    (["email", "slack", "discord"] as const).map((channel) => ({
      channel,
      enabled: true,
      events: ["allocation_overdue" as const],
    })),
  );
});
afterEach(async () => {
  vi.restoreAllMocks();
  await store?.dispose();
});

it("queues one Monday UTC digest across concurrent task connections and a restart, then again next week", async () => {
  const other = store.createSyncClient();
  try {
    const results = await Promise.all([
      maintainProposals(store.db, env, monday),
      maintainProposals(drizzle(other, { schema: s }), env, monday),
    ]);
    expect(results.reduce((n, r) => n + r.overdue, 0)).toBe(1);
    expect((await maintainProposals(store.db, env, new Date("2030-01-07T23:59:59Z"))).overdue).toBe(
      0,
    );
    const rows = await store.db.select().from(s.notificationOutbox);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      channel: "email",
      recipientUserId: "admin",
      message: { event: "allocation_overdue", weekOf: "2030-01-07" },
    });
    expect(JSON.stringify(rows[0].message)).not.toContain("Borrower");
    expect((await maintainProposals(store.db, env, new Date("2030-01-14T00:00:00Z"))).overdue).toBe(
      1,
    );
  } finally {
    await other.end();
  }
});
it("schedules only on Monday in UTC and does no work while delivery is paused", async () => {
  for (const date of ["2030-01-06T23:59:59Z", "2030-01-08T00:00:00Z", "2030-01-07T00:30:00+02:00"])
    expect((await maintainProposals(store.db, env, new Date(date))).overdue).toBe(0);
  expect(
    (await maintainProposals(store.db, { ...env, NOTIFICATIONS_DELIVERY: "disabled" }, monday))
      .overdue,
  ).toBe(0);
  expect(await store.db.select().from(s.notificationOutbox)).toHaveLength(0);
});
it("skips empty or disabled digests without consuming the week's marker", async () => {
  await store.db
    .update(s.allocations)
    .set({ status: "ended", endedAt: new Date() })
    .where(eq(s.allocations.id, allocationId));
  expect((await maintainProposals(store.db, env, monday)).overdue).toBe(0);
  await store.db
    .update(s.allocations)
    .set({ status: "active", endedAt: null })
    .where(eq(s.allocations.id, allocationId));
  await store.db.update(s.notificationSettings).set({ enabled: false });
  expect((await maintainProposals(store.db, env, monday)).overdue).toBe(0);
  await store.db.update(s.notificationSettings).set({ enabled: true });
  expect((await maintainProposals(store.db, env, monday)).overdue).toBe(1);
});
it("delivers one admin email through the outbox with borrower, asset, UTC due date and days overdue", async () => {
  const [loan] = await store.db
    .select()
    .from(s.allocations)
    .where(eq(s.allocations.id, allocationId));
  const [asset] = await store.db.select().from(s.assets).where(eq(s.assets.id, loan.assetId));
  const [second] = await store.db
    .insert(s.assets)
    .values({
      assetTag: "DIG-002",
      typeId: asset.typeId,
      serialNumber: "second",
    })
    .returning();
  await store.db.insert(s.allocations).values({
    assetId: second.id,
    personId: loan.personId,
    locationId: loan.locationId,
    startsAt: loan.startsAt,
    expectedEndAt: loan.expectedEndAt,
    createdBy: "admin",
  });

  await maintainProposals(store.db, env, monday);
  const preview = vi.spyOn(console, "info").mockImplementation(() => {});
  await deliverOutbox(store, configuredDelivery(store.db, env));
  expect(preview).toHaveBeenCalledOnce();
  const rendered = preview.mock.calls[0][1] as {
    subject: string;
    text: string;
    html: string;
  };
  expect(rendered.subject).toContain("Weekly overdue");
  expect(rendered.text).toContain("Borrower <script>");
  expect(rendered.text).toContain("DIG-001");
  expect(rendered.text).toContain("DIG-002");
  expect(rendered.text).toContain("Instrument & sensor");
  expect(rendered.text).toContain("2020-01-02T00:00:00.000Z UTC");
  expect(rendered.text).toContain(
    `Days overdue: ${Math.ceil((Date.now() - new Date("2020-01-02Z").getTime()) / 86400000)}`,
  );
  expect(rendered.text).not.toContain("PRIVATE ADDRESS");
  expect(rendered.text).not.toContain("borrower@example.invalid");
  expect(rendered.html).toContain("Borrower &lt;script&gt;");
  expect((await store.db.select().from(s.notificationOutbox))[0].status).toBe("sent");
});
it("rechecks admin authority and current overdue custody, and suppresses queued legacy borrower/chat reminders", async () => {
  await maintainProposals(store.db, env, monday);
  const [row] = await store.db.select().from(s.notificationOutbox);
  const deliver = configuredDelivery(store.db, env);
  await store.db.update(s.user).set({ role: "user" }).where(eq(s.user.id, "admin"));
  expect(await deliver(row)).toBe("skipped");
  await store.db.update(s.user).set({ role: "admin" }).where(eq(s.user.id, "admin"));
  expect(await deliver({ ...row, channel: "slack" })).toBe("skipped");
  expect(
    await deliver({
      ...row,
      message: {
        event: "allocation_overdue",
        proposalId: "legacy",
        reference: "legacy",
        status: "approved",
        collectOn: "",
        returnBy: "",
        withChanges: false,
        audience: "requester",
      },
      recipientUserId: "borrower",
    }),
  ).toBe("skipped");
  await store.db
    .update(s.allocations)
    .set({ status: "ended", endedAt: new Date() })
    .where(eq(s.allocations.id, allocationId));
  expect(await deliver(row)).toBe("skipped");
});
it("rolls back the weekly marker if queue insertion fails", async () => {
  await store.client.unsafe(
    "CREATE FUNCTION reject_digest() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'outbox refused'; END $$; CREATE TRIGGER reject_digest BEFORE INSERT ON notification_outbox FOR EACH ROW EXECUTE FUNCTION reject_digest()",
  );
  await expect(maintainProposals(store.db, env, monday)).rejects.toThrow();
  expect(
    await store.db
      .select()
      .from(s.events)
      .where(sql`${s.events.payload}->>'weekOf' = '2030-01-07'`),
  ).toHaveLength(0);
  await store.client.unsafe(
    "DROP TRIGGER reject_digest ON notification_outbox; DROP FUNCTION reject_digest()",
  );
  expect((await maintainProposals(store.db, env, monday)).overdue).toBe(1);
});
