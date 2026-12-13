import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";

import * as s from "../../../../../db/schema.ts";
import { testDatabase } from "../../../../../testing/database.ts";
import { retentionCategories } from "../../../core/models/retention.ts";
import { createRetentionManifest } from "../../../infrastructure/adapters/retention-manifest.server.ts";
import {
  registerRetentionSnapshot,
  retentionTransaction,
} from "../../services/retention-ledger.server.ts";
import { redactApprovedPersonInTransaction } from "./redact-approved-person.server.ts";

let store: Awaited<ReturnType<typeof testDatabase>>;
const admin = "person-delete-admin",
  personId = randomUUID();
let decisionId: string, genotypeId: string, eventId: string;
const owner = () => drizzle(store.inspect, { schema: s });
async function decision(
  person: string,
  notBefore = new Date(Date.now() - 1000).toISOString(),
  supersedes?: string,
) {
  const date = new Date(Date.now() - 2000).toISOString();
  const manifest = createRetentionManifest({
    schemaVersion: 1,
    id: randomUUID(),
    issuedAt: date,
    decisions: [
      {
        id: randomUUID(),
        kind: "redact_person",
        subject: { kind: "person", id: person },
        categories: [...retentionCategories],
        reason: "Owner reviewed the complete non-account inventory",
        approved: true,
        approvedBy: admin,
        approvedAt: date,
        notBefore,
        ...(supersedes ? { supersedes } : {}),
      },
    ],
  });
  await registerRetentionSnapshot(owner(), manifest.canonical, "person-delete-v1", admin);
  return manifest.manifest.decisions[0].id;
}
beforeAll(async () => {
  store = await testDatabase(4, true);
  await store.db.insert(s.user).values({
    id: admin,
    name: "Deletion operator",
    email: "delete-admin@example.invalid",
    role: "admin",
    accessStatus: "approved",
  });
  await store.db.insert(s.people).values({
    id: personId,
    name: "Indirect Contact",
    email: "indirect-contact@example.invalid",
  });
  const [project] = await store.db
    .insert(s.projects)
    .values({
      name: "Seed research",
      piPersonId: personId,
      notes: "Private contact details without a repeated alias",
    })
    .returning();
  const [event] = await store.db
    .insert(s.events)
    .values({
      actor: admin,
      kind: "person_updated",
      payload: {
        personId,
        projectId: project.id,
        name: "Indirect Contact",
        notes: "Contact indirect-contact@example.invalid",
      },
    })
    .returning();
  eventId = event.id;
  const [collection] = await store.db.select().from(s.seedCollections);
  const [genotype] = await store.db
    .insert(s.seedGenotypes)
    .values({
      organizationId: collection.organizationId,
      collectionId: collection.id,
      actorId: admin,
      code: "G-PERSON-01",
      name: "From Indirect Contact",
    })
    .returning();
  genotypeId = genotype.id;
  decisionId = await decision(personId);
});
afterAll(async () => {
  await store?.dispose();
});
it("previews without contact, case, event, seed or outcome mutation and rejects runtime execution", async () => {
  const before =
    await store.inspect`select (select count(*) from public.user)::int as users,(select count(*) from privacy_requests)::int as cases,(select count(*) from events)::int as events`;
  const result = await retentionTransaction(owner(), admin, (tx) =>
    redactApprovedPersonInTransaction(tx, decisionId, admin),
  );
  expect(result).toMatchObject({
    personRedactions: 1,
    people: 1,
    events: 1,
    seedTextRows: 1,
  });
  expect(
    await store.inspect`select (select count(*) from public.user)::int as users,(select count(*) from privacy_requests)::int as cases,(select count(*) from events)::int as events`,
  ).toEqual(before);
  expect((await store.db.select().from(s.people).where(eq(s.people.id, personId)))[0].name).toBe(
    "Indirect Contact",
  );
  expect(await store.inspect`select * from privacy_owner.retention_outcomes`).toHaveLength(0);
  await expect(
    store.db.transaction((tx) => redactApprovedPersonInTransaction(tx, decisionId, admin, true)),
  ).rejects.toThrow("offline database owner");
});
it("refuses not-yet-due and superseded decisions before any text mutation", async () => {
  const futurePerson = randomUUID();
  await store.db.insert(s.people).values({ id: futurePerson, name: "Future contact" });
  const future = await decision(futurePerson, "2099-01-01T00:00:00Z");
  await expect(
    retentionTransaction(owner(), admin, (tx) =>
      redactApprovedPersonInTransaction(tx, future, admin, true),
    ),
  ).rejects.toThrow("not yet due");
  const newer = await decision(futurePerson, "2099-02-01T00:00:00Z", future);
  await expect(
    retentionTransaction(owner(), admin, (tx) =>
      redactApprovedPersonInTransaction(tx, future, admin, true),
    ),
  ).rejects.toThrow("superseded");
  expect(newer).not.toBe(future);
});
it("refuses linked/colliding accounts and protected seed identifiers before changing a contact", async () => {
  const linked = randomUUID(),
    collision = randomUUID(),
    protectedPerson = randomUUID();
  await store.db.insert(s.people).values([
    { id: linked, name: "Linked contact", userId: admin },
    {
      id: collision,
      name: "Collision contact",
      email: "delete-admin@example.invalid",
    },
    {
      id: protectedPerson,
      name: "Protected Contact",
      email: "protected-contact@example.invalid",
    },
  ]);
  const [collection] = await store.db.select().from(s.seedCollections);
  await store.db.insert(s.seedGenotypes).values({
    organizationId: collection.organizationId,
    collectionId: collection.id,
    actorId: admin,
    code: "Protected Contact",
    name: "Protected scientific identity",
  });
  for (const person of [linked, collision, protectedPerson]) {
    const id = await decision(person);
    await expect(
      retentionTransaction(owner(), admin, (tx) =>
        redactApprovedPersonInTransaction(tx, id, admin, true),
      ),
    ).rejects.toThrow(person === protectedPerson ? "protected" : "account");
    expect(
      (await store.db.select().from(s.people).where(eq(s.people.id, person)))[0].deactivatedAt,
    ).toBeNull();
  }
  expect(await store.inspect`select * from privacy_owner.seed_text_redactions`).toHaveLength(0);
  expect(await store.inspect`select * from privacy_owner.event_redactions`).toHaveLength(0);
});

it("stops for manual review when another account or contact shares the subject name", async () => {
  for (const kind of ["account", "contact"]) {
    const id = randomUUID(),
      name = `Same Name ${kind}`;
    await store.db.insert(s.people).values({ id, name, email: `${id}@example.invalid` });
    if (kind === "account")
      await store.db.insert(s.user).values({
        id: randomUUID(),
        name,
        email: "separate-account@example.invalid",
      });
    else
      await store.db.insert(s.people).values({ name, email: "separate-contact@example.invalid" });
    const approved = await decision(id);
    for (const execute of [false, true])
      await expect(
        retentionTransaction(owner(), admin, (tx) =>
          redactApprovedPersonInTransaction(tx, approved, admin, execute),
        ),
      ).rejects.toThrow("protected field requires manual review");
    expect((await store.db.select().from(s.people).where(eq(s.people.id, id)))[0]).toMatchObject({
      name,
      deactivatedAt: null,
    });
    expect(
      await store.inspect`select * from privacy_owner.retention_outcomes where decision_id=${approved}`,
    ).toHaveLength(0);
  }
});

it("rolls person/seed/event patches back together and executes idempotently without synthetic accounts/cases", async () => {
  const baseline =
    await store.inspect`select (select count(*) from public.user)::int as users,(select count(*) from privacy_requests)::int as cases`;
  await expect(
    retentionTransaction(owner(), admin, async (tx) => {
      await redactApprovedPersonInTransaction(tx, decisionId, admin, true);
      throw new Error("later failure");
    }),
  ).rejects.toThrow("later failure");
  expect((await store.db.select().from(s.people).where(eq(s.people.id, personId)))[0].name).toBe(
    "Indirect Contact",
  );
  const preview = await retentionTransaction(owner(), admin, (tx) =>
    redactApprovedPersonInTransaction(tx, decisionId, admin),
  );
  const result = await retentionTransaction(owner(), admin, (tx) =>
    redactApprovedPersonInTransaction(tx, decisionId, admin, true),
  );
  expect(result).toEqual(preview);
  const person = (await store.db.select().from(s.people).where(eq(s.people.id, personId)))[0];
  expect(person).toMatchObject({
    id: personId,
    name: "Former contact",
    email: null,
    openjiiUserId: null,
    userId: null,
  });
  expect(person.deactivatedAt).toBeInstanceOf(Date);
  expect(
    (await store.db.select().from(s.seedGenotypes).where(eq(s.seedGenotypes.id, genotypeId)))[0],
  ).toMatchObject({ id: genotypeId, code: "G-PERSON-01", actorId: admin });
  expect(
    (await store.db.select().from(s.events).where(eq(s.events.id, eventId)))[0].payload,
  ).toMatchObject({ personId, name: `redacted:${decisionId}` });
  expect(
    await store.inspect`select (select count(*) from public.user)::int as users,(select count(*) from privacy_requests)::int as cases`,
  ).toEqual(baseline);
  const repeated = await retentionTransaction(owner(), admin, (tx) =>
    redactApprovedPersonInTransaction(tx, decisionId, admin, true),
  );
  expect(repeated).toMatchObject({
    alreadyApplied: 1,
    personRedactions: 0,
    people: 0,
  });
});
