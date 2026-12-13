import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";

import * as s from "../../../../../db/schema.ts";
import { testDatabase } from "../../../../../testing/database.ts";
import { seedAuthorization } from "../../services/seed-authorization.server.ts";
import { getPacketStock } from "../get-packet-stock/get-packet-stock.server.ts";
import { recordStockMovement } from "./record-stock-movement.server.ts";

let store: Awaited<ReturnType<typeof testDatabase>>;
let authorize: ReturnType<typeof seedAuthorization>;
let packetId: string;
beforeAll(async () => {
  store = await testDatabase(4, true);
  const actorId = "stock-command-ui";
  await store.db.insert(s.user).values({
    id: actorId,
    name: "Member",
    email: "stock-ui@example.test",
    accessStatus: "approved",
  });
  const [collection] = await store.db.select().from(s.seedCollections);
  const owner = {
    organizationId: collection.organizationId,
    collectionId: collection.id,
    actorId,
  };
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
  const [lot] = await store.db
    .insert(s.seedLots)
    .values({ ...owner, code: "UI-STOCK" })
    .returning();
  const [packet] = await store.db
    .insert(s.seedPackets)
    .values({
      ...owner,
      lotId: lot.id,
      code: "UI-PACKET",
      labelCode: "S01234567",
      stockUnit: "seeds",
    })
    .returning();
  packetId = packet.id;
});
afterAll(async () => {
  await store?.dispose();
});
it("records researcher stock with server-derived units and replays the command's original ids", async () => {
  const input = {
    requestId: randomUUID(),
    packetId,
    kind: "receipt" as const,
    amount: "5",
    reason: "Opening count",
  };
  const first = await recordStockMovement(store.db, authorize, input);
  expect(await recordStockMovement(store.db, authorize, input)).toEqual(first);
  expect((await getPacketStock(store.db, authorize, packetId)).balance).toBe("5");
  await expect(
    recordStockMovement(store.db, authorize, {
      ...input,
      requestId: randomUUID(),
      amount: "0.5",
    }),
  ).rejects.toThrow("whole");
  await recordStockMovement(store.db, authorize, {
    requestId: randomUUID(),
    packetId,
    kind: "withdrawal",
    amount: "2",
    reason: "Sowing",
  });
  await recordStockMovement(store.db, authorize, {
    requestId: randomUUID(),
    packetId,
    kind: "correction",
    correction: "count_reset",
    amount: "1",
    correctsMovementId: first.movementId,
    reason: "Physical recount",
  });
  expect((await getPacketStock(store.db, authorize, packetId)).balance).toBe("1");
  expect((await getPacketStock(store.db, authorize, packetId)).movements).toHaveLength(3);
});
