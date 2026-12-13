import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";

import { testDatabase } from "../testing/database.ts";
import * as s from "./schema.ts";

let store: Awaited<ReturnType<typeof testDatabase>>;
let trial: typeof s.seedTrials.$inferSelect;
let plot: typeof s.seedPlots.$inferSelect;
let scope: { organizationId: string; collectionId: string; actorId: string };
beforeAll(async () => {
  store = await testDatabase(3, true);
  await store.db.insert(s.user).values({
    id: "trial-actor",
    name: "Pilot",
    email: "trial@example.test",
    accessStatus: "approved",
  });
  const [collection] = await store.db.select().from(s.seedCollections);
  scope = {
    organizationId: collection.organizationId,
    collectionId: collection.id,
    actorId: "trial-actor",
  };
  [trial] = await store.db
    .insert(s.seedTrials)
    .values({
      ...scope,
      code: "T-000001",
      name: "Trial",
      season: "Spring",
      site: "Greenhouse",
    })
    .returning();
  [plot] = await store.db
    .insert(s.seedPlots)
    .values({
      ...scope,
      trialId: trial.id,
      identifier: " 001 ",
      replicate: "01",
    })
    .returning();
});
afterAll(async () => {
  await store?.dispose();
});
it("preserves literal plot labels and scopes uniqueness to one trial", async () => {
  expect(plot.identifier).toBe(" 001 ");
  expect(plot.replicate).toBe("01");
  await expect(
    store.db.insert(s.seedPlots).values({
      ...scope,
      trialId: trial.id,
      identifier: plot.identifier,
      replicate: "different",
    }),
  ).rejects.toThrow();
  for (const identifier of ["001", "1", "A", "a"])
    await store.db
      .insert(s.seedPlots)
      .values({ ...scope, trialId: trial.id, identifier, replicate: "" });
  const [other] = await store.db
    .insert(s.seedTrials)
    .values({
      ...scope,
      code: "T-000002",
      name: "Other",
      season: "Spring",
      site: "Greenhouse",
    })
    .returning();
  await store.db.insert(s.seedPlots).values({
    ...scope,
    trialId: other.id,
    identifier: plot.identifier,
    replicate: "01",
  });
});
it("rejects cross-collection plot relationships", async () => {
  const [other] = await store.db
    .insert(s.seedCollections)
    .values({ organizationId: "other-org", name: "Other" })
    .returning();
  await expect(
    store.db.insert(s.seedPlots).values({
      ...scope,
      organizationId: other.organizationId,
      collectionId: other.id,
      trialId: trial.id,
      identifier: "private",
      replicate: "",
    }),
  ).rejects.toThrow();
});
it("keeps trial codes and saved plot match keys permanent", async () => {
  await expect(
    store.client`update seed_trials set code='changed' where id=${trial.id}`,
  ).rejects.toThrow("Seed identity is permanent");
  await expect(
    store.client`update seed_plots set identifier='001' where id=${plot.id}`,
  ).rejects.toThrow("Seed plot identity is permanent");
  await expect(
    store.client`update seed_plots set replicate='1' where id=${plot.id}`,
  ).rejects.toThrow("Seed plot identity is permanent");
  await expect(store.client`delete from seed_plots where id=${plot.id}`).rejects.toThrow();
});
it.each(["seed_sowings", "seed_sowing_cancellations"])(
  "runtime cannot rewrite, delete or truncate %s",
  async (table) => {
    const [rights] =
      await store.client`select has_table_privilege(current_user, ${table}, 'INSERT') as insert, has_table_privilege(current_user, ${table}, 'UPDATE') as update, has_table_privilege(current_user, ${table}, 'DELETE') as delete, has_table_privilege(current_user, ${table}, 'TRUNCATE') as truncate`;
    expect(rights).toEqual({
      insert: true,
      update: false,
      delete: false,
      truncate: false,
    });
    await expect(
      store.client.unsafe(`update ${table} set actor_id='forged'`),
    ).rejects.toMatchObject({ code: "42501" });
    await expect(store.client.unsafe(`delete from ${table}`)).rejects.toMatchObject({
      code: "42501",
    });
  },
);
it("allocates trial counters without changing existing counter kinds", async () => {
  await store.db.insert(s.seedCounters).values({
    organizationId: scope.organizationId,
    collectionId: scope.collectionId,
    kind: "trial",
  });
  await expect(
    store.db.insert(s.seedCounters).values({
      organizationId: scope.organizationId,
      collectionId: scope.collectionId,
      kind: randomUUID(),
    }),
  ).rejects.toThrow();
});
