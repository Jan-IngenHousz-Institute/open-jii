import { eq } from "drizzle-orm";
import { afterAll, beforeAll, expect, it } from "vitest";

import { bootstrapTypes } from "../modules/equipment/application/use-cases/bootstrap-instrument-types/bootstrap-instrument-types.server.ts";
import { testDatabase } from "../testing/database.ts";
import { seedDemo } from "./demo-seed.server.ts";
import * as s from "./schema.ts";

let store: Awaited<ReturnType<typeof testDatabase>>;
beforeAll(async () => {
  store = await testDatabase();
  expect(await seedDemo(store.db)).toBe(true);
});
afterAll(async () => {
  await store?.dispose();
});
it("migrates a fresh schema and seeds usable examples without login sessions", async () => {
  expect((await store.db.select().from(s.assets)).length).toBe(260);
  expect((await store.db.select().from(s.session)).length).toBe(0);
  expect((await store.db.select().from(s.account)).length).toBe(0);
  expect((await store.db.select().from(s.requests)).length).toBe(1);
  expect(await seedDemo(store.db)).toBe(false);
  expect((await store.db.select().from(s.assets)).length).toBe(260);
});
it("refuses bootstrap-first seeding with guidance instead of silently skipping", async () => {
  const fresh = await testDatabase();
  try {
    await bootstrapTypes(fresh.db);
    await expect(seedDemo(fresh.db)).rejects.toThrow(
      "Run db:seed before db:bootstrap on a fresh disposable local database",
    );
    expect(await fresh.db.select().from(s.assets)).toHaveLength(0);
    expect(await fresh.db.select().from(s.people)).toHaveLength(0);
  } finally {
    await fresh.dispose();
  }
});
it("database refuses duplicate canonical serials and tags", async () => {
  const [asset] = await store.db.select().from(s.assets).limit(1);
  await expect(
    store.db.insert(s.assets).values({
      assetTag: "NEW-UNIQUE",
      typeId: asset.typeId,
      serialNumber: asset.serialNumber,
    }),
  ).rejects.toThrow();
  await expect(
    store.db.insert(s.assets).values({
      assetTag: asset.assetTag,
      typeId: asset.typeId,
      serialNumber: "UNIQUE",
    }),
  ).rejects.toThrow();
});
it("database refuses overlapping reservations and multiple active allocations", async () => {
  const [allocation] = await store.db
    .select()
    .from(s.allocations)
    .where(eq(s.allocations.status, "active"))
    .limit(1);
  const { id: _id, ...copy } = allocation;
  await expect(store.db.insert(s.allocations).values(copy)).rejects.toThrow();
  await expect(
    store.db.insert(s.allocations).values({ ...copy, status: "planned" }),
  ).rejects.toThrow();
});
it("preserves append-only history and permanent asset tags", async () => {
  const [event] = await store.db.select().from(s.events).limit(1);
  await expect(
    store.db.update(s.events).set({ kind: "tampered" }).where(eq(s.events.id, event.id)),
  ).rejects.toThrow();
  await expect(store.db.delete(s.events).where(eq(s.events.id, event.id))).rejects.toThrow();
  const [asset] = await store.db.select().from(s.assets).limit(1);
  await expect(
    store.db.update(s.assets).set({ assetTag: "REUSED" }).where(eq(s.assets.id, asset.id)),
  ).rejects.toThrow();
  await expect(store.db.delete(s.assets).where(eq(s.assets.id, asset.id))).rejects.toThrow();
});
