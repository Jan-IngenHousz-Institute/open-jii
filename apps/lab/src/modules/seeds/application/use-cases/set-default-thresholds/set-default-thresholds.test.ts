import { eq } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";

import * as s from "../../../../../db/schema.ts";
import { testDatabase } from "../../../../../testing/database.ts";
import { seedAuthorization } from "../../services/seed-authorization.server.ts";
import { runSeedCommand } from "../../services/seed-command.server.ts";
import { applyStockMovements } from "../../services/seed-stock.server.ts";
import { seedWrite } from "../../services/seed-store.server.ts";
import { getLotStatus } from "../get-lot-status/get-lot-status.server.ts";
import { getStatusSettings } from "../get-status-settings/get-status-settings.server.ts";
import { listLotEventRecords } from "../list-lot-event-records/list-lot-event-records.server.ts";
import { listLotStatuses } from "../list-lot-statuses/list-lot-statuses.server.ts";
import { setLotLifecycle } from "../set-lot-lifecycle/set-lot-lifecycle.server.ts";
import { setLotThreshold } from "../set-lot-threshold/set-lot-threshold.server.ts";
import { setDefaultThresholds } from "./set-default-thresholds.server.ts";

let store: Awaited<ReturnType<typeof testDatabase>>;
let member: ReturnType<typeof seedAuthorization>;
let admin: ReturnType<typeof seedAuthorization>;
let owner: { organizationId: string; collectionId: string; actorId: string };
beforeAll(async () => {
  store = await testDatabase(4, true);
  await store.db.insert(s.user).values([
    {
      id: "status-member",
      name: "Member",
      email: "status-member@example.test",
      role: "user",
      accessStatus: "approved",
    },
    {
      id: "status-admin",
      name: "Admin",
      email: "status-admin@example.test",
      role: "admin",
      accessStatus: "approved",
    },
  ]);
  const [collection] = await store.db.select().from(s.seedCollections);
  const auth = (id: string) =>
    seedAuthorization(
      store.db,
      async () => ({ id, accessStatus: "approved" }),
      () => ({
        SEEDS_PILOT: JSON.stringify({
          organizationId: collection.organizationId,
          userIds: ["status-member", "status-admin"],
        }),
      }),
    );
  member = auth("status-member");
  admin = auth("status-admin");
  owner = {
    organizationId: collection.organizationId,
    collectionId: collection.id,
    actorId: "status-member",
  };
});
afterAll(async () => {
  await store?.dispose();
});

it("lets only a current administrator save reasoned unit-specific collection defaults", async () => {
  const data = {
    requestId: randomUUID(),
    grams: "0.375",
    seeds: "4",
    reason: "Small sowing reserve",
  };
  await expect(setDefaultThresholds(store.db, member, data)).rejects.toThrow("administrator");
  const first = await setDefaultThresholds(store.db, admin, data);
  expect(await setDefaultThresholds(store.db, admin, data)).toEqual(first);
  expect(await getStatusSettings(store.db, member)).toEqual({
    grams: "0.375",
    seeds: "4",
    canEditDefaults: false,
  });
  await expect(
    setDefaultThresholds(store.db, admin, {
      ...data,
      requestId: randomUUID(),
      seeds: "1.5",
    }),
  ).rejects.toThrow("whole");
  await expect(
    setDefaultThresholds(store.db, admin, {
      ...data,
      requestId: randomUUID(),
      reason: " ",
    }),
  ).rejects.toThrow();
  await store.db.update(s.user).set({ role: "user" }).where(eq(s.user.id, "status-admin"));
  await expect(
    setDefaultThresholds(store.db, admin, {
      ...data,
      requestId: randomUUID(),
    }),
  ).rejects.toThrow("administrator");
  await expect(setDefaultThresholds(store.db, admin, data)).rejects.toThrow("administrator");
  await store.db.update(s.user).set({ role: "admin" }).where(eq(s.user.id, "status-admin"));
});

async function lot(unit: "grams" | "seeds" = "grams") {
  const [record] = await store.db
    .insert(s.seedLots)
    .values({ ...owner, code: randomUUID() })
    .returning();
  const [packet] = await store.db
    .insert(s.seedPackets)
    .values({
      ...owner,
      code: randomUUID(),
      labelCode: `S${randomUUID()
        .replaceAll("-", "")
        .slice(0, 8)
        .toUpperCase()
        .replace(/[ILOU]/g, "A")}`,
      lotId: record.id,
      stockUnit: unit,
    })
    .returning();
  return { ...record, packetId: packet.id, unit };
}
async function stock(
  packetId: string,
  unit: "grams" | "seeds",
  kind: "receipt" | "withdrawal",
  amount: string,
) {
  return seedWrite(store.db, member, (tx, scope) =>
    runSeedCommand(
      tx,
      scope,
      {
        requestId: randomUUID(),
        kind: "stock",
        payload: { packetId, unit, kind, amount },
      },
      async (command) => ({
        result: { packetId },
        apply: async () => {
          await applyStockMovements(tx, scope, command, [
            {
              id: randomUUID(),
              packetId,
              unit,
              kind,
              amount,
              reason: "Stock fixture",
            },
          ]);
        },
      }),
    ),
  );
}
it("keeps reasoned saved lifecycle independent of automatically changing stock and replays its audit once", async () => {
  const record = await lot();
  await stock(record.packetId, record.unit, "receipt", "0.3");
  const input = {
    requestId: randomUUID(),
    lotId: record.id,
    lifecycle: "quarantined" as const,
    reason: "Inspection pending",
  };
  const result = await setLotLifecycle(store.db, member, input);
  expect(await setLotLifecycle(store.db, member, input)).toEqual(result);
  expect(await getLotStatus(store.db, member, record.id)).toMatchObject({
    lifecycle: "quarantined",
    attention: "low",
    balance: "0.3",
  });
  const history = await listLotEventRecords(store.db, member, record.id);
  expect(history.filter((event) => event.kind === "lot_lifecycle_changed")).toMatchObject([
    {
      reason: "Inspection pending",
      payload: { before: "active", after: "quarantined" },
    },
  ]);
  await stock(record.packetId, record.unit, "withdrawal", "0.3");
  expect(await getLotStatus(store.db, member, record.id)).toMatchObject({
    lifecycle: "quarantined",
    attention: "used_up",
    balance: "0",
  });
  expect((await listLotStatuses(store.db, member, "low")).map((row) => row.id)).not.toContain(
    record.id,
  );
  expect((await listLotStatuses(store.db, member, "used_up")).map((row) => row.id)).toContain(
    record.id,
  );
});

it("lets members override or restore thresholds with exact whole-seed validation and an audit", async () => {
  const record = await lot("seeds");
  await stock(record.packetId, record.unit, "receipt", "3");
  const input = {
    requestId: randomUUID(),
    lotId: record.id,
    threshold: "2",
    reason: "Reserve for a small trial",
  };
  const first = await setLotThreshold(store.db, member, input);
  expect(await setLotThreshold(store.db, member, input)).toEqual(first);
  expect(await getLotStatus(store.db, member, record.id)).toMatchObject({
    thresholdOverride: "2",
    threshold: "2",
    thresholdSource: "lot",
    attention: "normal",
  });
  await expect(
    setLotThreshold(store.db, member, {
      ...input,
      requestId: randomUUID(),
      threshold: "1.5",
    }),
  ).rejects.toThrow("whole");
  expect(
    (await listLotEventRecords(store.db, member, record.id)).filter(
      (row) => row.kind === "lot_threshold_changed",
    ),
  ).toMatchObject([{ reason: input.reason, payload: { before: null, after: "2" } }]);
  await setLotThreshold(store.db, member, {
    ...input,
    requestId: randomUUID(),
    threshold: null,
    reason: "Use the collection reserve",
  });
  expect(await getLotStatus(store.db, member, record.id)).toMatchObject({
    thresholdOverride: null,
    thresholdSource: "collection",
    threshold: "4",
    attention: "low",
  });
  await store.db.insert(s.seedPackets).values({
    ...owner,
    code: randomUUID(),
    labelCode: "SZZZZZZZZ",
    lotId: record.id,
    stockUnit: "grams",
  });
  expect(await getLotStatus(store.db, member, record.id)).toMatchObject({
    attention: "unknown",
    unknownReason: "mixed_units",
    thresholdEditable: false,
  });
  await expect(
    setLotThreshold(store.db, member, {
      ...input,
      requestId: randomUUID(),
      threshold: null,
    }),
  ).rejects.toThrow("single stock unit");
});

it("hides other collections and rolls back lifecycle, audit and receipt together", async () => {
  const [other] = await store.db
    .insert(s.seedCollections)
    .values({ organizationId: "status-other-org", name: "Other collection" })
    .returning();
  const [foreign] = await store.db
    .insert(s.seedLots)
    .values({
      organizationId: other.organizationId,
      collectionId: other.id,
      actorId: owner.actorId,
      code: "FOREIGN",
    })
    .returning();
  for (const id of [foreign.id, randomUUID()]) {
    await expect(getLotStatus(store.db, member, id)).rejects.toThrow("Seed record was not found");
    await expect(
      setLotLifecycle(store.db, member, {
        requestId: randomUUID(),
        lotId: id,
        lifecycle: "discarded",
        reason: "Wrong owner",
      }),
    ).rejects.toThrow("Seed record was not found");
  }
  expect((await listLotStatuses(store.db, member)).map((row) => row.id)).not.toContain(foreign.id);
  const record = await lot();
  const data = {
    requestId: randomUUID(),
    lotId: record.id,
    lifecycle: "discarded" as const,
    reason: "Discard stock",
  };
  await store.inspect`revoke insert on seed_events from equipment_runtime`;
  try {
    await expect(setLotLifecycle(store.db, member, data)).rejects.toThrow(
      "Seed operation failed. Please retry.",
    );
  } finally {
    await store.inspect`grant insert on seed_events to equipment_runtime`;
  }
  expect(await getLotStatus(store.db, member, record.id)).toMatchObject({
    lifecycle: "active",
  });
  expect(await listLotEventRecords(store.db, member, record.id)).toHaveLength(0);
  await setLotLifecycle(store.db, member, data);
  expect(await getLotStatus(store.db, member, record.id)).toMatchObject({
    lifecycle: "discarded",
  });
  expect(await listLotEventRecords(store.db, member, record.id)).toHaveLength(1);
});

it("rechecks administrator authority after waiting for the domain lock", async () => {
  let release = () => {};
  let locked = () => {};
  const wait = new Promise<void>((resolve) => {
    release = resolve;
  });
  const lockReady = new Promise<void>((resolve) => {
    locked = resolve;
  });
  const blocker = store.inspect.begin(async (sql) => {
    await sql`select pg_advisory_xact_lock(742013)`;
    locked();
    await wait;
    await sql`update "user" set role='user' where id='status-admin'`;
  });
  await lockReady;
  let read = () => {};
  const readReady = new Promise<void>((resolve) => {
    read = resolve;
  });
  const pending = setDefaultThresholds(
    store.db,
    {
      ...admin,
      read: async () => {
        const scope = await admin.read();
        read();
        return scope;
      },
    },
    {
      requestId: randomUUID(),
      grams: "2",
      seeds: "2",
      reason: "Queued default change",
    },
  );
  await readReady;
  release();
  await blocker;
  await expect(pending).rejects.toThrow("administrator");
  expect(await getStatusSettings(store.db, member)).toMatchObject({
    grams: "0.375",
    seeds: "4",
  });
  await store.db.update(s.user).set({ role: "admin" }).where(eq(s.user.id, "status-admin"));
});
