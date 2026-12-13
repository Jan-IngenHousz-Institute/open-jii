import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { testDatabase } from "../testing/database.ts";
import * as s from "./schema.ts";

let store: Awaited<ReturnType<typeof testDatabase>>;
const actorId = "seed-pilot";
const otherOrg = "second-organization";
let collection: typeof s.seedCollections.$inferSelect;
let second: typeof s.seedCollections.$inferSelect;
let genotype: typeof s.seedGenotypes.$inferSelect;
let event: typeof s.seedEvents.$inferSelect;
beforeAll(async () => {
  store = await testDatabase(4, true);
  await store.db
    .insert(s.user)
    .values({ id: actorId, name: "Pilot", email: "seed-pilot@example.test" });
  [collection] = await store.db.select().from(s.seedCollections);
  [second] = await store.db
    .insert(s.seedCollections)
    .values({ organizationId: otherOrg, name: "Second" })
    .returning();
  [genotype] = await store.db
    .insert(s.seedGenotypes)
    .values({
      organizationId: collection.organizationId,
      collectionId: collection.id,
      actorId,
      code: "G-0001",
      name: "First",
    })
    .returning();
  [event] = await store.db
    .insert(s.seedEvents)
    .values({
      organizationId: collection.organizationId,
      collectionId: collection.id,
      actorId,
      kind: "created",
    })
    .returning();
});
afterAll(async () => {
  await store?.dispose();
});

describe("seed database ownership", () => {
  it("provisions one JII collection and allows overlapping human codes in a second organization", async () => {
    expect(collection.organizationId).toBe("1beb5413-3b39-4d16-81b9-87ea686dfb45");
    await store.db.insert(s.seedGenotypes).values({
      organizationId: otherOrg,
      collectionId: second.id,
      actorId,
      code: genotype.code,
      name: "Other private genotype",
    });
  });
  it("rejects cross-organization references even for the runtime role", async () => {
    await expect(
      store.db.insert(s.seedLots).values({
        organizationId: otherOrg,
        collectionId: second.id,
        actorId,
        code: "L-0001",
        genotypeId: genotype.id,
      }),
    ).rejects.toThrow();
    await expect(
      store.db.insert(s.seedGenotypes).values({
        organizationId: otherOrg,
        collectionId: collection.id,
        actorId,
        code: "G-0002",
        name: "Mismatched collection",
      }),
    ).rejects.toThrow();
    await expect(
      store.db.insert(s.seedEvents).values({
        organizationId: otherOrg,
        collectionId: second.id,
        actorId,
        kind: "correction",
        correctsId: event.id,
        reason: "Wrong owner",
      }),
    ).rejects.toThrow();
  });
  it("rejects changing an organization, collection or permanent code", async () => {
    await expect(
      store.client`update seed_genotypes set organization_id=${otherOrg}, collection_id=${second.id} where id=${genotype.id}`,
    ).rejects.toThrow("Seed identity is permanent");
    await expect(
      store.client`update seed_genotypes set code='replacement' where id=${genotype.id}`,
    ).rejects.toThrow("Seed identity is permanent");
    await expect(
      store.client`update seed_collections set organization_id='replacement' where id=${collection.id}`,
    ).rejects.toThrow("Seed identity is permanent");
    await expect(
      store.client`delete from seed_genotypes where id=${genotype.id}`,
    ).rejects.toThrow();
  });
});

describe("seed history", () => {
  it.each(["seed_events", "seed_commands"])(
    "runtime has insert/select but no update/delete on %s",
    async (table) => {
      const [rights] =
        await store.client`select has_table_privilege(current_user, ${table}, 'INSERT') as insert, has_table_privilege(current_user, ${table}, 'SELECT') as select, has_table_privilege(current_user, ${table}, 'UPDATE') as update, has_table_privilege(current_user, ${table}, 'DELETE') as delete`;
      expect(rights).toEqual({
        insert: true,
        select: true,
        update: false,
        delete: false,
      });
      await expect(
        store.client.unsafe(`update ${table} set actor_id='forged'`),
      ).rejects.toMatchObject({ code: "42501" });
      await expect(store.client.unsafe(`delete from ${table}`)).rejects.toMatchObject({
        code: "42501",
      });
      await expect(store.client.unsafe(`truncate ${table}`)).rejects.toMatchObject({
        code: "42501",
      });
    },
  );
  it("owner updates also require an approved single-use privacy authorization", async () => {
    await expect(
      store.inspect`update seed_events set kind='forged' where id=${event.id}`,
    ).rejects.toThrow("Seed history is append-only");
    await expect(store.inspect`delete from seed_events where id=${event.id}`).rejects.toThrow(
      "Seed history is append-only",
    );
  });
  it("corrections preserve originals, require a reason and stay scoped", async () => {
    const scope = {
      organizationId: collection.organizationId,
      collectionId: collection.id,
      actorId,
      kind: "correction",
      correctsId: event.id,
    };
    await expect(store.db.insert(s.seedEvents).values(scope)).rejects.toThrow();
    await store.db
      .insert(s.seedEvents)
      .values({ ...scope, reason: "Recorded against the wrong packet" });
    expect(await store.client`select id from seed_events where id=${event.id}`).toHaveLength(1);
  });
  it("permits only actor redaction by the owner with an approved erasure case", async () => {
    const caseId = randomUUID();
    await store.db.insert(s.user).values({
      id: "erased-seed-actor",
      name: "Erased",
      email: "erased-seed-actor@example.test",
    });
    await store.inspect`insert into privacy_requests (id,user_id,kind,status) values (${caseId},${actorId},'erasure','approved')`;
    await store.inspect`insert into privacy_owner.seed_history_redactions (table_name,row_id,organization_id,collection_id,case_id,actor_id) values ('seed_events',${event.id},${collection.organizationId},${collection.id},${caseId},'erased-seed-actor')`;
    await expect(
      store.client`select * from privacy_owner.seed_history_redactions`,
    ).rejects.toMatchObject({ code: "42501" });
    await store.inspect`update seed_events set actor_id='erased-seed-actor' where id=${event.id}`;
    expect(
      await store.inspect`select * from privacy_owner.seed_history_redactions where row_id=${event.id}`,
    ).toHaveLength(0);
    await expect(
      store.inspect`update seed_events set actor_id=${actorId} where id=${event.id}`,
    ).rejects.toThrow("Seed history is append-only");
  });
});

it("preserves creator and timestamp provenance on mutable records", async () => {
  await expect(
    store.client`update seed_genotypes set actor_id='replacement' where id=${genotype.id}`,
  ).rejects.toThrow("Seed identity is permanent");
  await expect(
    store.client`update seed_genotypes set created_at=clock_timestamp() where id=${genotype.id}`,
  ).rejects.toThrow("Seed identity is permanent");
});
it("orders events by insertion even when a command writes several facts together", async () => {
  const rows = await store.db.transaction(async (tx) => {
    const owner = {
      organizationId: collection.organizationId,
      collectionId: collection.id,
      actorId,
    };
    const [first] = await tx
      .insert(s.seedEvents)
      .values({ ...owner, kind: "first" })
      .returning();
    const [next] = await tx
      .insert(s.seedEvents)
      .values({
        ...owner,
        kind: "next",
        correctsId: first.id,
        reason: "Correction",
      })
      .returning();
    return [first, next];
  });
  expect(rows[1].sequence).toBeGreaterThan(rows[0].sequence);
});
it("cannot attribute a packet event to a different lot in the same organization", async () => {
  const owner = {
    organizationId: collection.organizationId,
    collectionId: collection.id,
    actorId,
  };
  const [lot] = await store.db
    .insert(s.seedLots)
    .values({ ...owner, code: "one" })
    .returning();
  const [otherLot] = await store.db
    .insert(s.seedLots)
    .values({ ...owner, code: "two" })
    .returning();
  const [packet] = await store.db
    .insert(s.seedPackets)
    .values({
      ...owner,
      code: "one",
      labelCode: "S01234567",
      stockUnit: "seeds",
      lotId: lot.id,
    })
    .returning();
  await expect(
    store.db.insert(s.seedEvents).values({
      ...owner,
      kind: "invalid",
      lotId: otherLot.id,
      packetId: packet.id,
    }),
  ).rejects.toThrow();
  await expect(
    store.client`update seed_packets set stock_unit='grams' where id=${packet.id}`,
  ).rejects.toThrow("Seed identity is permanent");
  await expect(
    store.client`update seed_packets set label_code='S12345678' where id=${packet.id}`,
  ).rejects.toThrow("Seed identity is permanent");
});
