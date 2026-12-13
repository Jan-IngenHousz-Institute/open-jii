import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";

import * as s from "../../../../db/schema.ts";
import { testDatabase } from "../../../../testing/database.ts";
import { runApprovedErasure, runApprovedErasureInTransaction } from "./privacy-owner.server.ts";

let store: Awaited<ReturnType<typeof testDatabase>>;
const subject = "tx-erasure-subject",
  admin = "tx-erasure-admin",
  caseId = randomUUID();
let genotypeId: string, eventId: string;
const owner = () => drizzle(store.inspect, { schema: s });
beforeAll(async () => {
  store = await testDatabase(4, true);
  await store.db.insert(s.user).values([
    {
      id: subject,
      name: "Transaction Subject",
      email: "tx-subject@example.invalid",
      accessStatus: "approved",
    },
    {
      id: admin,
      name: "Transaction Admin",
      email: "tx-admin@example.invalid",
      role: "admin",
      accessStatus: "approved",
    },
  ]);
  await store.db.insert(s.privacyRequests).values({
    id: caseId,
    userId: subject,
    kind: "erasure",
    status: "approved",
    decidedBy: admin,
    decisionReason: "Owner reviewed the complete processing record",
  });
  const [collection] = await store.db.select().from(s.seedCollections);
  const [genotype] = await store.db
    .insert(s.seedGenotypes)
    .values({
      organizationId: collection.organizationId,
      collectionId: collection.id,
      actorId: subject,
      code: "G-TX-01",
      name: "From Transaction Subject",
    })
    .returning();
  genotypeId = genotype.id;
  const [event] = await store.db
    .insert(s.seedEvents)
    .values({
      organizationId: collection.organizationId,
      collectionId: collection.id,
      actorId: subject,
      kind: "genotype_created",
      payload: { genotypeId },
    })
    .returning();
  eventId = event.id;
});
afterAll(async () => {
  await store?.dispose();
});

it("joins the caller transaction and rolls all account/seed/audit changes back after a later decision fails", async () => {
  await expect(
    owner().transaction(async (tx) => {
      const result = await runApprovedErasureInTransaction(tx, caseId, admin, true);
      expect(result.seedActors).toBeGreaterThan(0);
      expect(result.seedTextRows).toBeGreaterThan(0);
      throw new Error("later decision failed");
    }),
  ).rejects.toThrow("later decision failed");
  expect((await store.db.select().from(s.user).where(eq(s.user.id, subject)))[0].name).toBe(
    "Transaction Subject",
  );
  expect(
    (await store.db.select().from(s.seedGenotypes).where(eq(s.seedGenotypes.id, genotypeId)))[0]
      .name,
  ).toBe("From Transaction Subject");
  expect(
    (await store.db.select().from(s.seedEvents).where(eq(s.seedEvents.id, eventId)))[0].actorId,
  ).toBe(subject);
  expect(
    (await store.db.select().from(s.privacyRequests).where(eq(s.privacyRequests.id, caseId)))[0]
      .status,
  ).toBe("approved");
  expect(await store.db.select().from(s.accountClosures)).toHaveLength(0);
  expect(await store.inspect`select * from privacy_owner.seed_text_redactions`).toHaveLength(0);
});
it("rechecks current administrator authority inside that transaction", async () => {
  await expect(
    owner().transaction(async (tx) => {
      await tx.update(s.user).set({ role: "user" }).where(eq(s.user.id, admin));
      await runApprovedErasureInTransaction(tx, caseId, admin, true);
    }),
  ).rejects.toThrow("independent current administrator");
  expect((await store.db.select().from(s.user).where(eq(s.user.id, admin)))[0].role).toBe("admin");
});
it("acquires the common domain lock itself before inspecting the case", async () => {
  await store.db.transaction(async (holder) => {
    await holder.execute(sql`select pg_advisory_xact_lock(742013)`);
    await expect(
      owner().transaction(async (tx) => {
        await tx.execute(sql`set local lock_timeout='50ms'`);
        return runApprovedErasureInTransaction(tx, caseId, admin, false);
      }),
    ).rejects.toMatchObject({ cause: { code: "55P03" } });
  });
});
it("preserves the public wrapper's dry-run result and commits exactly one reviewed seed erasure", async () => {
  const wrapper = await runApprovedErasure(owner(), caseId, admin);
  const preview = await owner().transaction((tx) =>
    runApprovedErasureInTransaction(tx, caseId, admin),
  );
  expect(preview).toEqual(wrapper);
  const completed = await owner().transaction((tx) =>
    runApprovedErasureInTransaction(tx, caseId, admin, true),
  );
  expect(completed.seedTextRows).toBe(preview.seedTextRows);
  const [event] = await store.db.select().from(s.events).where(eq(s.events.kind, "privacy_erased"));
  expect(event.payload.seedTextRowsRedacted).toBe(preview.seedTextRows);
  expect(event.payload.seedActorsRedacted).toBe(preview.seedActors);
});
