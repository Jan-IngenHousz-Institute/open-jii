import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";

import * as s from "../../../../db/schema.ts";
import { testDatabase } from "../../../../testing/database.ts";
import { getPacketStock } from "../use-cases/get-packet-stock/get-packet-stock.server.ts";
import { seedAuthorization } from "./seed-authorization.server.ts";
import { runSeedCommand } from "./seed-command.server.ts";
import { applyStockMovements } from "./seed-stock.server.ts";
import type { SeedStockMovementInput } from "./seed-stock.server.ts";
import { seedWrite } from "./seed-store.server.ts";

let store: Awaited<ReturnType<typeof testDatabase>>;
let authorize: ReturnType<typeof seedAuthorization>;
let packetId: string;
let owner: { organizationId: string; collectionId: string; actorId: string };
let lotId: string;
beforeAll(async () => {
  store = await testDatabase(4, true);
  const actorId = "stock-member";
  await store.db.insert(s.user).values({
    id: actorId,
    name: "Member",
    email: "stock@example.test",
    accessStatus: "approved",
  });
  const [collection] = await store.db.select().from(s.seedCollections);
  authorize = seedAuthorization(
    store.db,
    async () => ({ id: actorId, accessStatus: "approved" }),
    () => ({
      SEEDS_PILOT: JSON.stringify({
        organizationId: collection.organizationId,
        userIds: [actorId],
      }),
    }),
  );
  owner = {
    organizationId: collection.organizationId,
    collectionId: collection.id,
    actorId,
  };
  const [lot] = await store.db
    .insert(s.seedLots)
    .values({ ...owner, code: "STOCK-LOT" })
    .returning();
  lotId = lot.id;
});
let serial = 0;
beforeEach(async () => {
  serial++;
  const [packet] = await store.db
    .insert(s.seedPackets)
    .values({
      ...owner,
      lotId,
      code: `STOCK-${serial}`,
      labelCode: `S${String(serial).padStart(8, "0")}`,
      stockUnit: "grams",
    })
    .returning();
  packetId = packet.id;
});

it("adds reasoned compensating corrections and count resets without changing the original", async () => {
  const original = movement("receipt", "5");
  await execute([original]);
  await execute([
    {
      id: randomUUID(),
      packetId,
      unit: "grams",
      kind: "correction",
      correction: "delta",
      amount: "-1.25",
      correctsMovementId: original.id,
      reason: "Receipt was overstated",
    },
  ]);
  expect((await read()).balance).toBe("3.75");
  await execute([
    {
      id: randomUUID(),
      packetId,
      unit: "grams",
      kind: "correction",
      correction: "count_reset",
      amount: "0.5",
      correctsMovementId: original.id,
      reason: "Physical count",
    },
  ]);
  const packet = await read();
  expect(packet.balance).toBe("0.5");
  expect(packet.movements[0].after).toBe("5");
  expect(packet.movements[1].correctsMovementId).toBe(original.id);
  expect(packet.movements[2].delta).toBe("-3.250");
  await expect(
    execute([
      {
        id: randomUUID(),
        packetId,
        unit: "grams",
        kind: "correction",
        correction: "count_reset",
        amount: "-1",
        correctsMovementId: original.id,
        reason: "Invalid count",
      },
    ]),
  ).rejects.toThrow();
});
afterAll(async () => {
  await store?.dispose();
});
function execute(movements: SeedStockMovementInput[], requestId = randomUUID()) {
  return seedWrite(store.db, authorize, (tx, scope) =>
    runSeedCommand(
      tx,
      scope,
      { requestId, kind: "stock", payload: { movements } },
      async (command) => ({
        result: { movementIds: movements.map((m) => m.id) },
        apply: async () => {
          await applyStockMovements(tx, scope, command, movements);
        },
      }),
    ),
  );
}
const read = () => getPacketStock(store.db, authorize, packetId);
function movement(kind: "receipt" | "withdrawal", amount: string): SeedStockMovementInput {
  return {
    id: randomUUID(),
    packetId,
    kind,
    unit: "grams",
    amount,
    reason: "Test stock",
  };
}

it("keeps unknown distinct from zero and records exact receipts and withdrawals once", async () => {
  expect((await read()).balance).toBeNull();
  await expect(execute([movement("withdrawal", "0.001")])).rejects.toThrow("unknown");
  await execute([movement("receipt", "0")]);
  expect((await read()).balance).toBe("0");
  await execute([movement("receipt", "1.251")]);
  const withdrawal = movement("withdrawal", "0.111");
  const requestId = randomUUID();
  const result = await execute([withdrawal], requestId);
  expect(await execute([withdrawal], requestId)).toEqual(result);
  const packet = await read();
  expect(packet.balance).toBe("1.14");
  expect(packet.movements.map((m) => m.after)).toEqual(["0", "1.251", "1.14"]);
});

it("refuses cumulative overdraw atomically and serializes competing withdrawals", async () => {
  await execute([movement("receipt", "1")]);
  await expect(
    execute([movement("withdrawal", "0.6"), movement("withdrawal", "0.6")]),
  ).rejects.toThrow("Available after earlier rows: 0.4 grams");
  expect((await read()).balance).toBe("1");
  expect((await read()).movements).toHaveLength(1);
  const results = await Promise.allSettled([
    execute([movement("withdrawal", "0.6")]),
    execute([movement("withdrawal", "0.6")]),
  ]);
  expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
  expect((await read()).balance).toBe("0.4");
  expect((await read()).movements).toHaveLength(2);
});

it("protects immutable movements from runtime and owner changes", async () => {
  const first = movement("receipt", "1");
  await execute([first]);
  await expect(
    store.client`update seed_stock_movements set reason='changed' where id=${first.id}`,
  ).rejects.toThrow("permission denied");
  await expect(store.client`delete from seed_stock_movements where id=${first.id}`).rejects.toThrow(
    "permission denied",
  );
  await expect(
    store.inspect`update seed_stock_movements set reason='changed' where id=${first.id}`,
  ).rejects.toThrow("append-only");
  await expect(
    store.inspect`delete from seed_stock_movements where id=${first.id}`,
  ).rejects.toThrow("append-only");
});

it("rolls stock back with a composite command when a later effect fails", async () => {
  const opening = movement("receipt", "2.5");
  const requestId = randomUUID();
  await expect(
    seedWrite(store.db, authorize, (tx, scope) =>
      runSeedCommand(
        tx,
        scope,
        { requestId, kind: "stock", payload: { movements: [opening] } },
        async (command) => ({
          result: { movementIds: [opening.id] },
          apply: async () => {
            await applyStockMovements(tx, scope, command, [opening]);
            throw new Error("Later import fact failed");
          },
        }),
      ),
    ),
  ).rejects.toThrow("Seed operation failed");
  expect((await read()).balance).toBeNull();
  expect((await read()).movements).toHaveLength(0);
  await execute([opening], requestId);
  expect((await read()).balance).toBe("2.5");
});

it("rolls the whole seedWrite back even when a caller catches a database or stock failure", async () => {
  const opening = movement("receipt", "2.5");
  const requestId = randomUUID();
  await expect(
    seedWrite(store.db, authorize, async (tx, scope) => {
      try {
        await runSeedCommand(
          tx,
          scope,
          { requestId, kind: "caught_database", payload: {} },
          async (command) => ({
            result: { movementId: opening.id },
            apply: async () => {
              await applyStockMovements(tx, scope, command, [opening]);
              await tx
                .insert(s.seedEvents)
                .values({ ...scope, id: opening.id, lotId, kind: "duplicate" });
            },
          }),
        );
      } catch {
        /* A composite caller must not accidentally commit success. */
      }
      return { claimedSuccess: true };
    }),
  ).rejects.toThrow("Seed command failed");
  expect((await read()).balance).toBeNull();
  expect((await read()).movements).toHaveLength(0);
  await expect(
    seedWrite(store.db, authorize, (tx, scope) =>
      runSeedCommand(
        tx,
        scope,
        { requestId, kind: "caught_stock", payload: {} },
        async (command) => ({
          result: { movementId: opening.id },
          apply: async () => {
            await applyStockMovements(tx, scope, command, [opening]);
            try {
              await applyStockMovements(tx, scope, command, [movement("withdrawal", "3")]);
            } catch {
              /* Still must fail the outer command. */
            }
          },
        }),
      ),
    ),
  ).rejects.toThrow("Seed command failed");
  expect((await read()).balance).toBeNull();
  await execute([opening], requestId);
  expect((await read()).balance).toBe("2.5");
});

it("resolves wrong-owner packets and corrections as absent", async () => {
  const [collection] = await store.db
    .insert(s.seedCollections)
    .values({ organizationId: randomUUID(), name: "Other" })
    .returning();
  const other = {
    ...owner,
    organizationId: collection.organizationId,
    collectionId: collection.id,
  };
  const [lot] = await store.db
    .insert(s.seedLots)
    .values({ ...other, code: "OTHER-LOT" })
    .returning();
  const [packet] = await store.db
    .insert(s.seedPackets)
    .values({
      ...other,
      lotId: lot.id,
      code: "OTHER-PACKET",
      labelCode: "S99999999",
      stockUnit: "grams",
    })
    .returning();
  await expect(getPacketStock(store.db, authorize, packet.id)).rejects.toThrow(
    "Seed record was not found",
  );
  await expect(execute([{ ...movement("receipt", "1"), packetId: packet.id }])).rejects.toThrow(
    "Seed record was not found",
  );
  await execute([movement("receipt", "1")]);
  await expect(
    execute([
      {
        id: randomUUID(),
        packetId,
        unit: "grams",
        kind: "correction",
        correction: "delta",
        amount: "1",
        correctsMovementId: randomUUID(),
        reason: "Wrong reference",
      },
    ]),
  ).rejects.toThrow("Seed record was not found");
  expect((await read()).balance).toBe("1");
});

it("rejects fractional seeds, mismatched units and overflow without rounding or stock effects", async () => {
  const [packet] = await store.db
    .insert(s.seedPackets)
    .values({
      ...owner,
      lotId,
      code: "SEED-COUNT",
      labelCode: "S88888888",
      stockUnit: "seeds",
    })
    .returning();
  await expect(
    execute([{ ...movement("receipt", "1.1"), packetId: packet.id, unit: "seeds" }]),
  ).rejects.toThrow("whole");
  await expect(execute([{ ...movement("receipt", "1"), packetId: packet.id }])).rejects.toThrow(
    "unit",
  );
  await execute([
    {
      ...movement("receipt", "99999999999999999"),
      packetId: packet.id,
      unit: "seeds",
    },
  ]);
  await expect(
    execute([{ ...movement("receipt", "1"), packetId: packet.id, unit: "seeds" }]),
  ).rejects.toThrow("Invalid seed amount");
  expect((await getPacketStock(store.db, authorize, packet.id)).balance).toBe("99999999999999999");
  expect((await getPacketStock(store.db, authorize, packet.id)).movements).toHaveLength(1);
});

it("preserves movement order and exact cumulative balances across SQL chunks", async () => {
  const receipts = Array.from({ length: 501 }, () => movement("receipt", "0.001"));
  await execute(receipts);
  const packet = await read();
  expect(packet.balance).toBe("0.501");
  expect(packet.movements.map((row) => row.id)).toEqual(receipts.map((row) => row.id));
  expect(packet.movements[250].after).toBe("0.251");
  expect(packet.movements[500].after).toBe("0.501");
});
