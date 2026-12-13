import { eq } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";

import * as s from "../../../../../db/schema.ts";
import { testDatabase } from "../../../../../testing/database.ts";
import { exportNonAccountPerson } from "./export-non-account-person.server.ts";

let store: Awaited<ReturnType<typeof testDatabase>>;
const admin = "person-helper-admin",
  personId = randomUUID(),
  otherId = randomUUID();
beforeAll(async () => {
  store = await testDatabase();
  await store.db.insert(s.user).values({
    id: admin,
    name: "Operator",
    email: "operator@example.invalid",
    role: "admin",
    accessStatus: "approved",
  });
  await store.db.insert(s.people).values([
    {
      id: personId,
      name: "Verified non-user",
      email: "non-user@example.invalid",
    },
    {
      id: otherId,
      name: "Third person secret",
      email: "third@example.invalid",
    },
  ]);
  await store.db.insert(s.projects).values({
    name: "Shared secret description",
    piPersonId: personId,
    notes: "Third person secret",
  });
  await store.db.insert(s.events).values([
    {
      actor: admin,
      kind: "person_updated",
      payload: {
        personId,
        before: { name: "Verified non-user" },
        after: { other: otherId, "Third person secret": "leak" },
      },
    },
    {
      actor: admin,
      kind: "person_updated",
      payload: { personId: otherId, notes: "Third person secret" },
    },
  ]);
});
afterAll(async () => {
  await store?.dispose();
});
it("exports only a verified unlinked contact and its structural references without creating an account", async () => {
  const before = await store.db.select().from(s.user);
  const result = await exportNonAccountPerson(store.db, admin, personId);
  expect(result.person.name).toBe("Verified non-user");
  expect(result.projects).toHaveLength(1);
  expect(result.events).toHaveLength(1);
  const text = JSON.stringify(result);
  for (const excluded of [otherId, "Third person secret", "Shared secret description", admin])
    expect(text).not.toContain(excluded);
  expect(result.exclusions).toContain("shared_text_and_external_records_require_manual_review");
  expect(await store.db.select().from(s.user)).toEqual(before);
  const audit = await store.db
    .select()
    .from(s.events)
    .where(eq(s.events.kind, "privacy_person_exported"));
  expect(audit).toHaveLength(1);
  expect(audit[0].actor).toBe(admin);
  expect(audit[0].payload).toEqual({
    personId,
    people: 1,
    requests: 0,
    allocations: 0,
    projects: 1,
    events: 1,
  });
  expect(JSON.stringify(audit[0].payload)).not.toContain("non-user@example.invalid");
  expect(JSON.stringify(audit[0].payload)).not.toContain("Verified non-user");
});
it("rejects current account links and email/provider collisions rather than synthesizing a subject account", async () => {
  await store.db.update(s.people).set({ userId: admin }).where(eq(s.people.id, personId));
  await expect(exportNonAccountPerson(store.db, admin, personId)).rejects.toThrow("account");
  await store.db
    .update(s.people)
    .set({ userId: null, email: "operator@example.invalid" })
    .where(eq(s.people.id, personId));
  await expect(exportNonAccountPerson(store.db, admin, personId)).rejects.toThrow("account");
  await store.db
    .update(s.people)
    .set({
      email: "non-user@example.invalid",
      openjiiUserId: "provider-collision",
    })
    .where(eq(s.people.id, personId));
  await store.db
    .update(s.user)
    .set({ openjiiUserId: "provider-collision" })
    .where(eq(s.user.id, admin));
  await expect(exportNonAccountPerson(store.db, admin, personId)).rejects.toThrow("account");
});
it("rechecks current administrator authority and refuses revoked operators", async () => {
  await store.db.update(s.user).set({ accessStatus: "revoked" }).where(eq(s.user.id, admin));
  await expect(exportNonAccountPerson(store.db, admin, otherId)).rejects.toThrow("administrator");
});

it("refuses an oversized copy rather than returning a truncated result", async () => {
  await store.db.update(s.user).set({ accessStatus: "approved" }).where(eq(s.user.id, admin));
  await store.db.insert(s.events).values(
    Array.from({ length: 1001 }, () => ({
      actor: admin,
      kind: "person_updated",
      payload: { personId: otherId },
    })),
  );
  await expect(exportNonAccountPerson(store.db, admin, otherId)).rejects.toThrow("delivery limit");
  expect(
    await store.db.select().from(s.events).where(eq(s.events.kind, "privacy_person_exported")),
  ).toHaveLength(1);
});
