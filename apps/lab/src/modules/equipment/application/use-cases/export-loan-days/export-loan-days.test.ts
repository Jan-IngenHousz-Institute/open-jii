import { parse } from "csv-parse/sync";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, expect, it } from "vitest";

import * as s from "../../../../../db/schema.ts";
import { testDatabase } from "../../../../../testing/database.ts";
import { bootstrapTypes } from "../bootstrap-instrument-types/bootstrap-instrument-types.server.ts";
import { exportLoanDays } from "./export-loan-days.server.ts";

let store: Awaited<ReturnType<typeof testDatabase>>;
const admin = { id: "loan-export-admin", role: "admin" };
const member = { id: "loan-export-member", role: "user" };
const period = { start: "2028-03-01", end: "2028-03-10" };
let projectId: string;
let personId: string;
let locationId: string;
let typeId: string;
let serial = 0;
beforeEach(async () => {
  store = await testDatabase(1, true);
  await bootstrapTypes(store.db);
  await store.db.insert(s.user).values(
    [admin, member].map((actor) => ({
      ...actor,
      name: actor.id,
      email: `${actor.id}@example.invalid`,
      emailVerified: true,
      accessStatus: "approved",
    })),
  );
  const [person] = await store.db
    .insert(s.people)
    .values({
      name: "Private borrower",
      email: "private-borrower@example.invalid",
    })
    .returning();
  personId = person.id;
  const [location] = await store.db
    .insert(s.locations)
    .values({
      name: "Private address",
      address: "Private address",
      kind: "field_site",
    })
    .returning();
  locationId = location.id;
  const [project] = await store.db
    .insert(s.projects)
    .values({
      name: "Research A",
      notes: "Private project notes",
      piPersonId: personId,
    })
    .returning();
  projectId = project.id;
  const [type] = await store.db.select().from(s.assetTypes).where(eq(s.assetTypes.key, "ambyte"));
  typeId = type.id;
});
afterEach(async () => {
  await store?.dispose();
});
async function unit(instrumentType = typeId, parentAssetId: string | null = null) {
  const key = ++serial;
  const [asset] = await store.db
    .insert(s.assets)
    .values({
      assetTag: `TEST-${key}`,
      typeId: instrumentType,
      serialNumber: `20:6E:F1:00:${Math.floor(key / 256)
        .toString(16)
        .padStart(2, "0")}:${(key % 256).toString(16).padStart(2, "0")}`,
      parentAssetId,
    })
    .returning();
  return asset.id;
}
async function loan(
  startsAt: string,
  endedAt: string | null,
  values: Partial<typeof s.allocations.$inferInsert> = {},
) {
  const assetId = values.assetId ?? (await unit());
  const [allocation] = await store.db
    .insert(s.allocations)
    .values({
      assetId,
      personId,
      locationId,
      projectId,
      startsAt: new Date(startsAt),
      endedAt: endedAt ? new Date(endedAt) : null,
      status: endedAt ? "ended" : "active",
      createdBy: admin.id,
      purpose: "Private purpose",
      notes: "Private loan notes",
      ...values,
    })
    .returning();
  return allocation;
}
async function rows(input = period) {
  return parse(await exportLoanDays(store.db, admin, input), {
    columns: true,
  }) as Record<string, string>[];
}
async function audit() {
  return store.db.select().from(s.events).where(eq(s.events.kind, "loan_days_exported"));
}
it("counts a same-day collection and return as one UTC loan-day", async () => {
  await loan("2028-03-02T09:00:00Z", "2028-03-02T17:00:00Z");
  expect(await rows()).toEqual([
    {
      project: "Research A",
      instrument_type: "Ambyte",
      units: "1",
      loans: "1",
      loan_days: "1",
    },
  ]);
});
it("counts open custody through the inclusive period end, ignoring its expected return", async () => {
  await loan("2028-03-05T23:59:00Z", null, {
    expectedEndAt: new Date("2028-03-06T12:00:00Z"),
  });
  expect(await rows()).toMatchObject([{ units: "1", loans: "1", loan_days: "6" }]);
});
it("clips collection and actual return to both period boundaries", async () => {
  await loan("2028-02-15T12:00:00Z", "2028-03-15T12:00:00Z");
  expect(await rows()).toMatchObject([{ loan_days: "10" }]);
});
it("counts distinct units separately from repeated loans, including kit children by their own type", async () => {
  const root = await unit();
  await loan("2028-03-01T12:00:00Z", "2028-03-02T12:00:00Z", { assetId: root });
  await loan("2028-03-04T12:00:00Z", "2028-03-04T15:00:00Z", { assetId: root });
  await loan("2028-03-01T12:00:00Z", "2028-03-03T12:00:00Z");
  const [childType] = await store.db
    .select()
    .from(s.assetTypes)
    .where(eq(s.assetTypes.key, "ambit"));
  const child = await unit(childType.id, root);
  await loan("2028-03-01T12:00:00Z", "2028-03-02T12:00:00Z", {
    assetId: child,
  });
  expect(await rows()).toEqual(
    expect.arrayContaining([
      {
        project: "Research A",
        instrument_type: "Ambyte",
        units: "2",
        loans: "3",
        loan_days: "6",
      },
      {
        project: "Research A",
        instrument_type: "Ambit",
        units: "1",
        loans: "1",
        loan_days: "2",
      },
    ]),
  );
});
it("uses UTC across offset, leap-day and midnight boundaries regardless of the database timezone", async () => {
  await store.client`set time zone 'Pacific/Honolulu'`;
  await loan("2028-02-29T23:30:00-02:00", "2028-03-02T00:30:00+02:00"); // Both on March 1 UTC.
  await loan("2028-02-28T23:59:00Z", "2028-03-01T00:00:00Z");
  expect(await rows({ start: "2028-02-29", end: "2028-03-01" })).toMatchObject([
    { units: "2", loans: "2", loan_days: "3" },
  ]);
});
it("includes a return on period start and collection on period end, excluding planned/cancelled/outside loans", async () => {
  await loan("2028-02-01T12:00:00Z", "2028-03-01T00:00:00Z");
  await loan("2028-03-10T23:59:00Z", "2028-03-11T12:00:00Z");
  await loan("2028-02-01T12:00:00Z", "2028-02-29T23:59:59Z");
  await loan("2028-03-11T00:00:00Z", null);
  for (const status of ["planned", "cancelled"] as const)
    await loan("2028-03-01T12:00:00Z", null, {
      status,
      expectedEndAt: new Date("2028-03-10T12:00:00Z"),
    });
  expect(await rows()).toMatchObject([{ units: "2", loans: "2", loan_days: "2" }]);
});
it("exports no-project loans and escapes spreadsheet formulas without exporting borrower or private fields", async () => {
  await store.db
    .update(s.projects)
    .set({ name: '=HYPERLINK("https://example.invalid")' })
    .where(eq(s.projects.id, projectId));
  await store.db
    .update(s.assetTypes)
    .set({ name: "+Instrument" })
    .where(eq(s.assetTypes.id, typeId));
  await loan("2028-03-02T09:00:00Z", "2028-03-02T17:00:00Z");
  await loan("2028-03-02T09:00:00Z", "2028-03-02T17:00:00Z", {
    projectId: null,
  });
  const csv = await exportLoanDays(store.db, admin, period);
  const result = parse(csv, { columns: true });
  expect(result).toHaveLength(2);
  expect(result).toContainEqual({
    project: "(no project)",
    instrument_type: "'+Instrument",
    units: "1",
    loans: "1",
    loan_days: "1",
  });
  expect(csv).toContain("'=HYPERLINK");
  expect(csv).not.toMatch(/private|@|TEST-/i);
});
it("records every successful export with its chosen period, including header-only exports", async () => {
  expect(await exportLoanDays(store.db, admin, period)).toBe(
    "project,instrument_type,units,loans,loan_days\n",
  );
  expect(await audit()).toMatchObject([
    {
      actor: admin.id,
      assetId: null,
      payload: { start: period.start, end: period.end, timezone: "UTC" },
    },
  ]);
});
it("rejects invalid or reversed date ranges without exporting or writing an audit event", async () => {
  for (const input of [
    { start: "2028-02-30", end: period.end },
    { start: period.end, end: period.start },
    { start: "", end: "" },
    { start: "0000-01-01", end: period.end },
  ])
    await expect(exportLoanDays(store.db, admin, input)).rejects.toThrow();
  expect(await audit()).toEqual([]);
});
it("rechecks current approved administrator authority instead of trusting a passed role", async () => {
  await expect(exportLoanDays(store.db, { ...member, role: "admin" }, period)).rejects.toThrow(
    "admin access",
  );
  await store.db.update(s.user).set({ accessStatus: "revoked" }).where(eq(s.user.id, admin.id));
  await expect(exportLoanDays(store.db, admin, period)).rejects.toThrow("approval");
  expect(await audit()).toEqual([]);
});
