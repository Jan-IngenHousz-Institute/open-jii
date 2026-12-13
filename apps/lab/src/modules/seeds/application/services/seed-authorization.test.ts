import { sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";

import * as s from "../../../../db/schema.ts";
import { testDatabase } from "../../../../testing/database.ts";
import { getCollectionRecord } from "../use-cases/get-collection-record/get-collection-record.server.ts";
import { getGenotypeRecord } from "../use-cases/get-genotype-record/get-genotype-record.server.ts";
import { getLotRecord } from "../use-cases/get-lot-record/get-lot-record.server.ts";
import { getPacketRecord } from "../use-cases/get-packet-record/get-packet-record.server.ts";
import { listGenotypeRecords } from "../use-cases/list-genotype-records/list-genotype-records.server.ts";
import { listLotEventRecords } from "../use-cases/list-lot-event-records/list-lot-event-records.server.ts";
import { listLotRecords } from "../use-cases/list-lot-records/list-lot-records.server.ts";
import {
  JII_SEED_ORGANIZATION,
  requireSeedScope,
  seedAuthorization,
  seedPilotAllows,
} from "./seed-authorization.server.ts";
import type { SeedAuthorization } from "./seed-authorization.server.ts";
import { seedRead, seedWrite } from "./seed-store.server.ts";

let store: Awaited<ReturnType<typeof testDatabase>>;
const principal = { id: "pilot-user", accessStatus: "approved" };
const otherPrincipal = { id: "second-pilot", accessStatus: "approved" };
const firstEnvironment = {
  SEEDS_PILOT: JSON.stringify({
    organizationId: JII_SEED_ORGANIZATION,
    userIds: [principal.id],
  }),
};
const secondEnvironment = {
  SEEDS_PILOT: JSON.stringify({
    organizationId: "second-org",
    userIds: [otherPrincipal.id],
  }),
};
let authorize: SeedAuthorization;
let authorizeSecond: SeedAuthorization;
let genotypeId: string;
let privateLot: string;
let privateLabel: string;
beforeAll(async () => {
  store = await testDatabase(4, true);
  authorize = seedAuthorization(
    store.db,
    async () => principal,
    () => firstEnvironment,
  );
  authorizeSecond = seedAuthorization(
    store.db,
    async () => otherPrincipal,
    () => secondEnvironment,
  );
  await store.db.insert(s.user).values(
    [principal, otherPrincipal].map((p) => ({
      ...p,
      name: "Pilot",
      email: `${p.id}@example.test`,
    })),
  );
  await store.db
    .insert(s.seedCollections)
    .values({ organizationId: "second-org", name: "Other collection" });
  for (const auth of [authorize, authorizeSecond]) {
    const scope = await auth.read();
    const owner = {
      organizationId: scope.organizationId,
      collectionId: scope.collectionId,
      actorId: scope.actorId,
    };
    const [genotype] = await store.db
      .insert(s.seedGenotypes)
      .values({ ...owner, code: "001", name: scope.organizationId })
      .returning();
    genotypeId = genotype.id;
    for (const code of ["001", ...(scope.organizationId === "second-org" ? ["private-lot"] : [])]) {
      const [lot] = await store.db
        .insert(s.seedLots)
        .values({ ...owner, code, genotypeId: genotype.id, originPlot: "001" })
        .returning();
      const labelCode = `S${randomUUID().replaceAll("-", "").slice(0, 8).toUpperCase()}`;
      await store.db.insert(s.seedPackets).values({
        ...owner,
        code,
        lotId: lot.id,
        labelCode,
        stockUnit: "seeds",
      });
      await store.db.insert(s.seedEvents).values({ ...owner, kind: "created", lotId: lot.id });
      if (code === "private-lot") {
        privateLot = lot.id;
        privateLabel = labelCode;
      }
    }
  }
});
afterAll(async () => {
  await store?.dispose();
});

it.each([
  undefined,
  "",
  "null",
  "{}",
  "bad-json",
  '{"organizationId":"org","userIds":[]}',
  '{"organizationId":"org","userIds":["pilot-user"],"enabled":true}',
])("closes Seeds for missing or malformed setting %s", async (setting) => {
  const env = { SEEDS_PILOT: setting };
  expect(seedPilotAllows(env, principal)).toBe(false);
  await expect(requireSeedScope(store.db, env, principal)).rejects.toThrow("Seeds are unavailable");
});
it("requires an approved, non-banned pilot identity independently of Equipment administrator role", async () => {
  for (const actor of [
    null,
    { ...principal, id: "admin-not-in-pilot" },
    { ...principal, banned: true },
    { ...principal, accessStatus: "pending" },
  ]) {
    await expect(requireSeedScope(store.db, firstEnvironment, actor)).rejects.toThrow(
      "Seeds are unavailable",
    );
  }
});
it("scopes every available read to its collection with overlapping codes", async () => {
  expect((await getCollectionRecord(store.db, authorize)).organizationId).toBe(
    JII_SEED_ORGANIZATION,
  );
  expect((await getCollectionRecord(store.db, authorizeSecond)).organizationId).toBe("second-org");
  expect((await listGenotypeRecords(store.db, authorize)).map((g) => g.name)).toEqual([
    JII_SEED_ORGANIZATION,
  ]);
  expect((await getGenotypeRecord(store.db, authorizeSecond, "001")).name).toBe("second-org");
  expect((await getGenotypeRecord(store.db, authorize, "001")).name).toBe(JII_SEED_ORGANIZATION);
  expect(await listLotRecords(store.db, authorize)).toHaveLength(1);
  expect(await listLotRecords(store.db, authorizeSecond)).toHaveLength(2);
  expect(await listLotRecords(store.db, authorize, genotypeId)).toEqual([]);
  expect(await listLotEventRecords(store.db, authorize, privateLot)).toEqual([]);
  expect(await listLotEventRecords(store.db, authorizeSecond, privateLot)).toHaveLength(1);
  await expect(getPacketRecord(store.db, authorize, privateLabel)).rejects.toThrow(
    "Seed record was not found",
  );
  expect((await getPacketRecord(store.db, authorizeSecond, privateLabel)).organizationId).toBe(
    "second-org",
  );
  await expect(getLotRecord(store.db, authorize, "private-lot")).rejects.toThrow(
    "Seed record was not found",
  );
  expect(
    (await getLotRecord(store.db, authorize, "001")).packets.every(
      (p) => p.organizationId === JII_SEED_ORGANIZATION,
    ),
  ).toBe(true);
});
it("closing the pilot immediately refuses existing query instances and queued writes, retaining data", async () => {
  const env = { ...firstEnvironment };
  const auth = seedAuthorization(
    store.db,
    async () => principal,
    () => env,
  );
  expect(await listLotRecords(store.db, auth)).toHaveLength(1);
  env.SEEDS_PILOT = "";
  for (const read of [
    () => getCollectionRecord(store.db, auth),
    () => listGenotypeRecords(store.db, auth),
    () => getGenotypeRecord(store.db, auth, "001"),
    () => listLotRecords(store.db, auth),
    () => getLotRecord(store.db, auth, "001"),
    () => getPacketRecord(store.db, auth, privateLabel),
    () => listLotEventRecords(store.db, auth, privateLot),
  ]) {
    await expect(read()).rejects.toThrow("Seeds are unavailable");
  }
  let wrote = false;
  await expect(
    seedWrite(store.db, auth, async () => {
      wrote = true;
    }),
  ).rejects.toThrow("Seeds are unavailable");
  expect(wrote).toBe(false);
  env.SEEDS_PILOT = firstEnvironment.SEEDS_PILOT;
  expect(await listLotRecords(store.db, auth)).toHaveLength(1);
});
it("checks the gate again on the transaction connection once a write owns the lock", async () => {
  const env = { ...firstEnvironment };
  const access = seedAuthorization(
    store.db,
    async () => principal,
    () => env,
  );
  const original = access.read;
  access.read = async () => {
    const scope = await original();
    env.SEEDS_PILOT = "";
    return scope;
  };
  await expect(seedWrite(store.db, access, async () => "should not run")).rejects.toThrow(
    "Seeds are unavailable",
  );
});
it("rechecks actor closure under the write lock", async () => {
  await store.db.insert(s.accountClosures).values({ userId: principal.id });
  await expect(seedWrite(store.db, authorize, async () => "should not run")).rejects.toThrow(
    "Seeds are unavailable",
  );
});

it("does not expose database errors containing private seed details", async () => {
  await expect(
    seedRead(authorizeSecond, async () => {
      throw new Error("private genotype name and SQL parameters");
    }),
  ).rejects.toThrow("Seed operation failed. Please retry.");
  await expect(
    seedWrite(store.db, authorizeSecond, async () => {
      throw new Error("private genotype name and SQL parameters");
    }),
  ).rejects.toThrow("Seed operation failed. Please retry.");
});

it("finishes more queued seed writes than there are pool connections", async () => {
  await Promise.all(
    Array.from({ length: 12 }, () =>
      seedWrite(store.db, authorizeSecond, async (tx) => {
        await tx.execute(sql`select pg_sleep(0.005)`);
        return "committed";
      }),
    ),
  );
});
