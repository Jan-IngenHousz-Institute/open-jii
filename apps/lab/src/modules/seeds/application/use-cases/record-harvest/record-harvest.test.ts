import { eq } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";

import * as s from "../../../../../db/schema.ts";
import { testDatabase } from "../../../../../testing/database.ts";
import { assertSeedParentAcyclic } from "../../services/lot-ancestry.server.ts";
import {
  JII_SEED_ORGANIZATION,
  seedAuthorization,
} from "../../services/seed-authorization.server.ts";
import { seedWrite } from "../../services/seed-store.server.ts";
import { cancelSowing } from "../cancel-sowing/cancel-sowing.server.ts";
import { confirmSowings } from "../confirm-sowings/confirm-sowings.server.ts";
import { createTrial } from "../create-trial/create-trial.server.ts";
import { getLotGenealogy } from "../get-lot-genealogy/get-lot-genealogy.server.ts";
import { listTrialHarvests } from "../list-trial-harvests/list-trial-harvests.server.ts";
import { recordCross } from "../record-cross/record-cross.server.ts";
import { saveSowingDraft } from "../save-sowing-draft/save-sowing-draft.server.ts";
import { recordHarvest } from "./record-harvest.server.ts";

let store: Awaited<ReturnType<typeof testDatabase>>;
let authorize: ReturnType<typeof seedAuthorization>;
let collectionId: string;
let serial = 0;
const actorId = "harvest-pilot";
beforeAll(async () => {
  store = await testDatabase(4, true);
  await store.db.insert(s.user).values({
    id: actorId,
    name: "Harvester",
    email: "harvest@example.test",
    accessStatus: "approved",
  });
  collectionId = (await store.db.select().from(s.seedCollections))[0].id;
  authorize = seedAuthorization(
    store.db,
    async () => ({ id: actorId, accessStatus: "approved" }),
    () => ({
      SEEDS_PILOT: JSON.stringify({
        organizationId: JII_SEED_ORGANIZATION,
        userIds: [actorId],
      }),
    }),
  );
});
afterAll(async () => {
  await store?.dispose();
});
async function source() {
  const n = String(++serial);
  const owner = {
    organizationId: JII_SEED_ORGANIZATION,
    collectionId,
    actorId,
  };
  const [genotype] = await store.db
    .insert(s.seedGenotypes)
    .values({ ...owner, code: `G-fixture-${n}`, name: "Parent genotype" })
    .returning();
  const [lot] = await store.db
    .insert(s.seedLots)
    .values({ ...owner, code: `L-fixture-${n}`, genotypeId: genotype.id })
    .returning();
  const [packet] = await store.db
    .insert(s.seedPackets)
    .values({
      ...owner,
      lotId: lot.id,
      code: `P-fixture-${n}`,
      labelCode: `S${n.padStart(8, "0")}`,
      stockUnit: "seeds",
      balance: "100",
    })
    .returning();
  const { trialId } = await createTrial(store.db, authorize, {
    requestId: randomUUID(),
    name: "Harvest trial",
    season: "2026",
    site: "Greenhouse",
    experimentReference: null,
  });
  const draft = await saveSowingDraft(store.db, authorize, {
    requestId: randomUUID(),
    trialId,
    draftId: null,
    version: null,
    identifier: ` 00${n} `,
    replicate: "01",
    packetId: packet.id,
    unit: "seeds",
    amount: "10",
    sownOn: "2026-05-01",
  });
  const confirmed = await confirmSowings(store.db, authorize, {
    requestId: randomUUID(),
    trialId,
    drafts: [{ draftId: draft.draftId, version: draft.version }],
  });
  return { lot, packet, genotype, trialId, sowingId: confirmed.sowingIds[0] };
}
const harvest = (sourceSowingId: string, amount: string | null = null) => ({
  requestId: randomUUID(),
  sourceSowingId,
  occurredOn: "2026-11-13",
  stockUnit: "seeds",
  amount,
});
async function packet(id: string) {
  return (await store.db.select().from(s.seedPackets).where(eq(s.seedPackets.id, id)))[0];
}
async function lot(id: string) {
  return (await store.db.select().from(s.seedLots).where(eq(s.seedLots.id, id)))[0];
}
it("records an unknown harvest once, inherits the current genotype and leaves parent stock unchanged", async () => {
  const f = await source();
  const owner = {
    organizationId: JII_SEED_ORGANIZATION,
    collectionId,
    actorId,
  };
  const [current] = await store.db
    .insert(s.seedGenotypes)
    .values({ ...owner, code: "G-current", name: "Updated parent genotype" })
    .returning();
  await store.db
    .update(s.seedLots)
    .set({ genotypeId: current.id })
    .where(eq(s.seedLots.id, f.lot.id));
  const value = harvest(f.sowingId);
  const [result, retry] = await Promise.all([
    recordHarvest(store.db, authorize, value),
    recordHarvest(store.db, authorize, value),
  ]);
  expect(retry).toEqual(result);
  expect((await packet(result.packetId)).balance).toBeNull();
  expect((await lot(result.lotId)).genotypeId).toBe(current.id);
  expect((await packet(f.packet.id)).balance).toBe("90.000");
  expect(result.movementId).toBeNull();
  const lineage = await getLotGenealogy(store.db, authorize, result.lotId);
  expect(lineage.parents).toEqual([{ role: "sown", lotId: f.lot.id, code: f.lot.code }]);
  expect((await getLotGenealogy(store.db, authorize, f.lot.id)).children).toContainEqual({
    role: "sown",
    lotId: result.lotId,
    code: (await lot(result.lotId)).code,
  });
  expect(
    (await listTrialHarvests(store.db, authorize, f.trialId)).find(
      (row) => row.id === result.harvestId,
    )?.amount,
  ).toBeNull();
  await expect(recordHarvest(store.db, authorize, { ...value, amount: "1" })).rejects.toThrow(
    "different input",
  );
  const second = await recordHarvest(store.db, authorize, {
    ...harvest(f.sowingId, "12"),
    occurredOn: "2026-11-14",
  });
  expect(second.lotId).not.toBe(result.lotId);
  expect((await packet(second.packetId)).balance).toBe("12.000");
  expect((await packet(f.packet.id)).balance).toBe("90.000");
  const [movement] = await store.db
    .select()
    .from(s.seedStockMovements)
    .where(eq(s.seedStockMovements.id, second.movementId ?? randomUUID()));
  const [fact] = await store.db
    .select()
    .from(s.seedHarvests)
    .where(eq(s.seedHarvests.id, second.harvestId));
  expect(movement.commandId).toBe(fact.commandId);
});
it("distinguishes blank/unknown from known zero and rejects fractional seeds", async () => {
  const f = await source();
  const zero = await recordHarvest(store.db, authorize, harvest(f.sowingId, "0"));
  expect((await packet(zero.packetId)).balance).toBe("0.000");
  expect(zero.movementId).not.toBeNull();
  await expect(recordHarvest(store.db, authorize, harvest(f.sowingId, "0.5"))).rejects.toThrow();
  const grams = await recordHarvest(store.db, authorize, {
    ...harvest(f.sowingId, "0.125"),
    stockUnit: "grams",
  });
  expect((await packet(grams.packetId)).balance).toBe("0.125");
});
it("supports unknown cross parents and selfing while leaving the offspring genotype unassigned", async () => {
  const f = await source();
  const value = {
    requestId: randomUUID(),
    maternalLotId: f.lot.id,
    paternalLotId: f.lot.id,
    occurredOn: "2026-11-13",
    stockUnit: "seeds",
    amount: "5",
  };
  const result = await recordCross(store.db, authorize, value);
  expect(await recordCross(store.db, authorize, value)).toEqual(result);
  expect((await lot(result.lotId)).genotypeId).toBeNull();
  expect((await packet(result.packetId)).balance).toBe("5.000");
  expect((await packet(f.packet.id)).balance).toBe("90.000");
  expect((await getLotGenealogy(store.db, authorize, result.lotId)).parents).toEqual([
    { role: "maternal", lotId: f.lot.id, code: f.lot.code },
    { role: "paternal", lotId: f.lot.id, code: f.lot.code },
  ]);
  const unknown = await recordCross(store.db, authorize, {
    ...value,
    requestId: randomUUID(),
    maternalLotId: null,
    paternalLotId: null,
    amount: null,
  });
  expect((await getLotGenealogy(store.db, authorize, unknown.lotId)).parents).toEqual([
    { role: "maternal", lotId: null, code: null },
    { role: "paternal", lotId: null, code: null },
  ]);
  const crossed = await recordCross(store.db, authorize, {
    ...value,
    requestId: randomUUID(),
    maternalLotId: result.lotId,
    paternalLotId: null,
  });
  await expect(
    seedWrite(store.db, authorize, (tx, scope) =>
      assertSeedParentAcyclic(tx, scope, f.lot.id, crossed.lotId),
    ),
  ).rejects.toThrow("own ancestor");
  await expect(
    seedWrite(store.db, authorize, (tx, scope) =>
      assertSeedParentAcyclic(tx, scope, f.lot.id, f.lot.id),
    ),
  ).rejects.toThrow("own ancestor");
});
it("refuses cancelled sowings and foreign parent/source ids without revealing records", async () => {
  const f = await source();
  await cancelSowing(store.db, authorize, {
    requestId: randomUUID(),
    sowingId: f.sowingId,
    returnedAmount: "0",
    reason: "Never grew",
  });
  await expect(recordHarvest(store.db, authorize, harvest(f.sowingId))).rejects.toThrow(
    "Cancelled sowings",
  );
  await expect(recordHarvest(store.db, authorize, harvest(randomUUID()))).rejects.toThrow(
    "not found",
  );
  await expect(
    recordCross(store.db, authorize, {
      requestId: randomUUID(),
      maternalLotId: randomUUID(),
      paternalLotId: null,
      occurredOn: "2026-11-13",
      stockUnit: "seeds",
      amount: null,
    }),
  ).rejects.toThrow("not found");
});
it("rolls back new lot, packet, opening stock, counters, lineage, events and receipt on a late failure", async () => {
  const f = await source();
  const before =
    await store.inspect`select (select count(*) from seed_lots) lots,(select count(*) from seed_packets) packets,(select count(*) from seed_stock_movements) movements,(select count(*) from seed_harvests) harvests,(select count(*) from seed_lot_parents) parents,(select count(*) from seed_events) events,(select count(*) from seed_commands) commands`;
  const counters = await store.db.select().from(s.seedCounters);
  const value = harvest(f.sowingId, "20");
  await store.inspect.unsafe(
    "CREATE FUNCTION fail_harvest_parent() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'injected lineage failure'; END $$; CREATE TRIGGER fail_harvest_parent BEFORE INSERT ON seed_lot_parents FOR EACH ROW EXECUTE FUNCTION fail_harvest_parent()",
  );
  try {
    await expect(recordHarvest(store.db, authorize, value)).rejects.toThrow();
  } finally {
    await store.inspect.unsafe(
      "DROP TRIGGER fail_harvest_parent ON seed_lot_parents; DROP FUNCTION fail_harvest_parent()",
    );
  }
  expect(
    await store.inspect`select (select count(*) from seed_lots) lots,(select count(*) from seed_packets) packets,(select count(*) from seed_stock_movements) movements,(select count(*) from seed_harvests) harvests,(select count(*) from seed_lot_parents) parents,(select count(*) from seed_events) events,(select count(*) from seed_commands) commands`,
  ).toEqual(before);
  expect(await store.db.select().from(s.seedCounters)).toEqual(counters);
  expect((await packet(f.packet.id)).balance).toBe("90.000");
  expect((await packet((await recordHarvest(store.db, authorize, value)).packetId)).balance).toBe(
    "20.000",
  );
});
it("keeps facts immutable, registers private actor fields and exposes only public genealogy fields", async () => {
  const f = await source();
  const result = await recordHarvest(store.db, authorize, harvest(f.sowingId, "1"));
  await expect(
    store.client`update seed_harvests set amount=2 where id=${result.harvestId}`,
  ).rejects.toThrow();
  await expect(
    store.inspect`update seed_lot_parents set role='maternal' where harvest_id=${result.harvestId}`,
  ).rejects.toThrow("append-only");
  function walk(v: unknown) {
    if (v && typeof v === "object")
      for (const [k, c] of Object.entries(v)) {
        expect(["organizationId", "collectionId", "actorId", "commandId"]).not.toContain(k);
        walk(c);
      }
  }
  walk(await getLotGenealogy(store.db, authorize, result.lotId));
  walk(await listTrialHarvests(store.db, authorize, f.trialId));
});

it("enforces compound packet/lot/harvest and parent collection foreign keys", async () => {
  const f = await source();
  const g = await source();
  const [command] = await store.db.select().from(s.seedCommands).limit(1);
  await expect(
    store.db.insert(s.seedHarvests).values({
      organizationId: JII_SEED_ORGANIZATION,
      collectionId,
      actorId,
      commandId: command.id,
      kind: "cross",
      sourceSowingId: null,
      lotId: f.lot.id,
      packetId: g.packet.id,
      occurredOn: "2026-11-13",
      amount: null,
      stockUnit: "seeds",
      movementId: null,
    }),
  ).rejects.toThrow();
  const created = await recordHarvest(store.db, authorize, harvest(f.sowingId));
  await expect(
    store.db.insert(s.seedLotParents).values({
      organizationId: JII_SEED_ORGANIZATION,
      collectionId,
      actorId,
      harvestId: created.harvestId,
      childLotId: g.lot.id,
      parentLotId: f.lot.id,
      role: "maternal",
    }),
  ).rejects.toThrow();
  const [otherCollection] = await store.db
    .insert(s.seedCollections)
    .values({ organizationId: "foreign-harvest-org", name: "Foreign" })
    .returning();
  const [foreignLot] = await store.db
    .insert(s.seedLots)
    .values({
      organizationId: otherCollection.organizationId,
      collectionId: otherCollection.id,
      actorId,
      code: "L-foreign",
    })
    .returning();
  await expect(
    recordCross(store.db, authorize, {
      requestId: randomUUID(),
      maternalLotId: foreignLot.id,
      paternalLotId: null,
      occurredOn: "2026-11-13",
      stockUnit: "seeds",
      amount: null,
    }),
  ).rejects.toThrow("not found");
  await expect(
    store.db.insert(s.seedLotParents).values({
      organizationId: JII_SEED_ORGANIZATION,
      collectionId,
      actorId,
      harvestId: created.harvestId,
      childLotId: created.lotId,
      parentLotId: foreignLot.id,
      role: "maternal",
    }),
  ).rejects.toThrow();
});
