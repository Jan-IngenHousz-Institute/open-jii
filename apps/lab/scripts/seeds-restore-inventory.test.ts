import { eq } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";

import * as s from "../src/db/schema.ts";
import { seedAuthorization } from "../src/modules/seeds/application/services/seed-authorization.server.ts";
import { runSeedCommand } from "../src/modules/seeds/application/services/seed-command.server.ts";
import { applyStockMovements } from "../src/modules/seeds/application/services/seed-stock.server.ts";
import { seedWrite } from "../src/modules/seeds/application/services/seed-store.server.ts";
import { testDatabase } from "../src/testing/database.ts";
import { inspectSeedCopy, rehearseSeedCopy } from "./seeds-restore-rehearsal.ts";

let store: Awaited<ReturnType<typeof testDatabase>>;
let packetId: string;
beforeAll(async () => {
  store = await testDatabase();
  await store.db.insert(s.user).values({
    id: "rehearsal-fixture",
    name: "Confidential researcher",
    email: "rehearsal@example.test",
    accessStatus: "approved",
  });
  const [collection] = await store.db.select().from(s.seedCollections);
  const owner = {
    organizationId: collection.organizationId,
    collectionId: collection.id,
    actorId: "rehearsal-fixture",
  };
  const [genotype] = await store.db
    .insert(s.seedGenotypes)
    .values({ ...owner, code: "COPY-G", name: "Confidential genotype" })
    .returning();
  const [lot] = await store.db
    .insert(s.seedLots)
    .values({ ...owner, code: "COPY-L", genotypeId: genotype.id })
    .returning();
  const [packet] = await store.db
    .insert(s.seedPackets)
    .values({
      ...owner,
      code: "COPY-P",
      labelCode: "S01234567",
      lotId: lot.id,
      stockUnit: "grams",
    })
    .returning();
  packetId = packet.id;
  const auth = seedAuthorization(
    store.db,
    async () => ({ id: owner.actorId, accessStatus: "approved" }),
    () => ({
      SEEDS_PILOT: JSON.stringify({
        organizationId: owner.organizationId,
        userIds: [owner.actorId],
      }),
    }),
  );
  await seedWrite(store.db, auth, (tx, scope) =>
    runSeedCommand(
      tx,
      scope,
      { requestId: randomUUID(), kind: "rehearsal_fixture", payload: {} },
      async (command) => ({
        result: { ok: true },
        apply: async () => {
          await applyStockMovements(tx, scope, command, [
            {
              id: randomUUID(),
              packetId,
              kind: "receipt",
              unit: "grams",
              amount: "12.345",
              reason: "Confidential reason",
            },
          ]);
        },
      }),
    ),
  );
});
afterAll(async () => {
  await store?.dispose();
});
it("checks every live seed/privacy table and exact stock without exporting contents or changing records", async () => {
  const before = await store.db.select().from(s.seedStockMovements);
  const report = await inspectSeedCopy(store.client);
  expect(report.readOnly).toBe(true);
  expect(report.tables.map((table) => `${table.schema}.${table.name}`)).toContain(
    "privacy_owner.seed_history_redactions",
  );
  expect(report.tables.find((table) => table.name === "seed_packets")?.rows).toBe("1");
  expect(report.stock).toMatchObject({
    packetsKnown: 1,
    packetsUnknown: 0,
    lots: { normal: 1, unknown: 0, low: 0, used_up: 0 },
  });
  expect(JSON.stringify(report)).not.toMatch(/Confidential|COPY-|S01234567/);
  expect(await store.db.select().from(s.seedStockMovements)).toEqual(before);
});
it("refuses a future unregistered seed table and a missing owner table", async () => {
  await store.client`create table public.seed_unregistered_fixture (id uuid)`;
  try {
    await expect(inspectSeedCopy(store.client)).rejects.toThrow("inventory");
  } finally {
    await store.client`drop table public.seed_unregistered_fixture`;
  }
  await store.client`alter table privacy_owner.seed_history_redactions rename to missing_owner_fixture`;
  try {
    await expect(inspectSeedCopy(store.client)).rejects.toThrow("inventory");
  } finally {
    await store.client`alter table privacy_owner.missing_owner_fixture rename to seed_history_redactions`;
  }
});
it("refuses a projection inconsistent with its latest immutable stock movement", async () => {
  await store.db.update(s.seedPackets).set({ balance: "1" }).where(eq(s.seedPackets.id, packetId));
  try {
    await expect(inspectSeedCopy(store.client)).rejects.toThrow("stock");
  } finally {
    await store.db
      .update(s.seedPackets)
      .set({ balance: "12.345" })
      .where(eq(s.seedPackets.id, packetId));
  }
});

it("applies the additive release migrations to an older copy and preserves existing seed records", async () => {
  const folder = mkdtempSync(join(tmpdir(), "seeds-old-snapshot-"));
  let older: Awaited<ReturnType<typeof testDatabase>> | undefined;
  try {
    mkdirSync(join(folder, "meta"));
    const journal = JSON.parse(readFileSync("drizzle/meta/_journal.json", "utf8"));
    journal.entries = journal.entries.filter((entry: { idx: number }) => entry.idx < 22);
    writeFileSync(join(folder, "meta/_journal.json"), JSON.stringify(journal));
    for (const entry of journal.entries)
      copyFileSync(`drizzle/${entry.tag}.sql`, join(folder, `${entry.tag}.sql`));
    older = await testDatabase(5, false, folder);
    const [collection] = await older.db.select().from(s.seedCollections);
    await older.db.insert(s.user).values({
      id: "old-copy",
      name: "Old copy fixture",
      email: "old-copy@example.test",
    });
    await older.db.insert(s.seedGenotypes).values({
      organizationId: collection.organizationId,
      collectionId: collection.id,
      actorId: "old-copy",
      code: "OLD-COPY",
      name: "Retained genotype",
    });
    const report = await rehearseSeedCopy(older.client);
    expect(report.tables.some((table) => table.name === "seed_observations")).toBe(true);
    expect((await older.db.select().from(s.seedGenotypes))[0].name).toBe("Retained genotype");
  } finally {
    await older?.dispose();
    rmSync(folder, { recursive: true, force: true });
  }
});
