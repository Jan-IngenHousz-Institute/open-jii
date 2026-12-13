import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";

import * as s from "../../../../../db/schema.ts";
import { testDatabase } from "../../../../../testing/database.ts";
import { seedAuthorization } from "../../services/seed-authorization.server.ts";
import { createPlace } from "../create-place/create-place.server.ts";
import { getPacketPlace } from "../get-packet-place/get-packet-place.server.ts";
import { listPlaces } from "../list-places/list-places.server.ts";
import { removePlace } from "../remove-place/remove-place.server.ts";
import { movePacket } from "./move-packet.server.ts";

let store: Awaited<ReturnType<typeof testDatabase>>;
let authorize: ReturnType<typeof seedAuthorization>;
beforeAll(async () => {
  store = await testDatabase(4, true);
  const actorId = "storage-member";
  await store.db.insert(s.user).values({
    id: actorId,
    name: "Member",
    email: "storage@example.test",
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
});
afterAll(async () => {
  await store?.dispose();
});
it("creates exact scoped room/cabinet/box paths, refuses invalid parents and replays ids", async () => {
  const input = {
    requestId: randomUUID(),
    kind: "room" as const,
    name: "Seed store",
    parentId: null,
  };
  const room = await createPlace(store.db, authorize, input);
  expect(await createPlace(store.db, authorize, input)).toEqual(room);
  const cabinet = await createPlace(store.db, authorize, {
    requestId: randomUUID(),
    kind: "cabinet",
    name: "01",
    parentId: room.placeId,
  });
  const box = await createPlace(store.db, authorize, {
    requestId: randomUUID(),
    kind: "box",
    name: "001",
    parentId: cabinet.placeId,
  });
  const list = await listPlaces(store.db, authorize);
  expect(list.places.find((place) => place.id === box.placeId)?.path).toBe("Seed store / 01 / 001");
  await expect(
    createPlace(store.db, authorize, { ...input, requestId: randomUUID() }),
  ).rejects.toThrow("already exists");
  await expect(
    createPlace(store.db, authorize, {
      requestId: randomUUID(),
      kind: "box",
      name: "wrong",
      parentId: room.placeId,
    }),
  ).rejects.toThrow("cabinet");
  await expect(
    createPlace(store.db, authorize, {
      requestId: randomUUID(),
      kind: "room",
      name: "nested",
      parentId: box.placeId,
    }),
  ).rejects.toThrow("parent");
});

it("moves a packet and marks it not stored with one audited receipt per intent, without changing stock", async () => {
  const scope = await authorize.read();
  const [lot] = await store.db
    .insert(s.seedLots)
    .values({ ...scope, code: "STORAGE-LOT" })
    .returning();
  const [packet] = await store.db
    .insert(s.seedPackets)
    .values({
      ...scope,
      lotId: lot.id,
      code: "STORAGE-PACKET",
      labelCode: "S01234567",
      stockUnit: "grams",
    })
    .returning();
  const box = (await listPlaces(store.db, authorize)).places.find((place) => place.kind === "box");
  if (!box) throw new Error("Fixture box missing");
  const data = {
    requestId: randomUUID(),
    packetId: packet.id,
    toPlaceId: box.id,
    reason: "Put away",
  };
  const first = await movePacket(store.db, authorize, data);
  expect((await getPacketPlace(store.db, authorize, packet.id)).placeId).toBe(box.id);
  expect(
    (await listPlaces(store.db, authorize)).places.find((place) => place.id === box.id)?.packets,
  ).toEqual([
    {
      id: packet.id,
      code: packet.code,
      lotId: lot.id,
      lotCode: lot.code,
      placeId: box.id,
    },
  ]);
  expect(await movePacket(store.db, authorize, data)).toEqual(first);
  await expect(movePacket(store.db, authorize, { ...data, reason: "Different" })).rejects.toThrow(
    "already used",
  );
  await expect(
    removePlace(store.db, authorize, {
      requestId: randomUUID(),
      placeId: box.id,
    }),
  ).rejects.toThrow("holds packets");
  await movePacket(store.db, authorize, {
    ...data,
    requestId: randomUUID(),
    toPlaceId: null,
    reason: "Taken to bench",
  });
  expect((await getPacketPlace(store.db, authorize, packet.id)).placeId).toBeNull();
  expect(await movePacket(store.db, authorize, data)).toEqual(first);
  expect((await getPacketPlace(store.db, authorize, packet.id)).placeId).toBeNull();
  const events = await store.db.select().from(s.seedEvents);
  const moves = events.filter((event) => event.kind === "packet_moved");
  expect(
    moves.map((event) => ({
      actor: event.actorId,
      packet: event.packetId,
      lot: event.lotId,
      reason: event.reason,
      from: event.payload.fromPlaceId,
      to: event.payload.toPlaceId,
    })),
  ).toEqual([
    {
      actor: scope.actorId,
      packet: packet.id,
      lot: lot.id,
      reason: "Put away",
      from: null,
      to: box.id,
    },
    {
      actor: scope.actorId,
      packet: packet.id,
      lot: lot.id,
      reason: "Taken to bench",
      from: box.id,
      to: null,
    },
  ]);
  await expect(
    removePlace(store.db, authorize, {
      requestId: randomUUID(),
      placeId: box.id,
    }),
  ).rejects.toThrow("kept for history");
  const [unchanged] = await store.db.select().from(s.seedPackets);
  expect(unchanged.balance).toBeNull();
});

it("removes only unused leaves and isolates every lookup to the active collection", async () => {
  const room = await createPlace(store.db, authorize, {
    requestId: randomUUID(),
    name: "Temporary room",
    kind: "room",
    parentId: null,
  });
  const cabinet = await createPlace(store.db, authorize, {
    requestId: randomUUID(),
    name: "Temporary cabinet",
    kind: "cabinet",
    parentId: room.placeId,
  });
  await expect(
    removePlace(store.db, authorize, {
      requestId: randomUUID(),
      placeId: room.placeId,
    }),
  ).rejects.toThrow("child");
  const remove = { requestId: randomUUID(), placeId: cabinet.placeId };
  expect(await removePlace(store.db, authorize, remove)).toEqual({
    placeId: cabinet.placeId,
  });
  expect(await removePlace(store.db, authorize, remove)).toEqual({
    placeId: cabinet.placeId,
  });
  expect(
    (await listPlaces(store.db, authorize)).places.some((place) => place.id === cabinet.placeId),
  ).toBe(false);
  const scope = await authorize.read();
  const [other] = await store.db
    .insert(s.seedCollections)
    .values({ organizationId: "other-org", name: "Other" })
    .returning();
  const [place] = await store.db
    .insert(s.seedPlaces)
    .values({
      organizationId: other.organizationId,
      collectionId: other.id,
      actorId: scope.actorId,
      name: "Hidden room",
      kind: "room",
    })
    .returning();
  expect((await listPlaces(store.db, authorize)).places.some((row) => row.id === place.id)).toBe(
    false,
  );
  await expect(
    createPlace(store.db, authorize, {
      requestId: randomUUID(),
      name: "Hidden child",
      kind: "cabinet",
      parentId: place.id,
    }),
  ).rejects.toThrow("room");
  await expect(
    removePlace(store.db, authorize, {
      requestId: randomUUID(),
      placeId: place.id,
    }),
  ).rejects.toThrow("not found");
  const [packet] = await store.db.select().from(s.seedPackets);
  await expect(
    movePacket(store.db, authorize, {
      requestId: randomUUID(),
      packetId: packet.id,
      toPlaceId: place.id,
      reason: "Cross collection",
    }),
  ).rejects.toThrow("not found");
  expect(() =>
    movePacket(store.db, authorize, {
      requestId: randomUUID(),
      packetId: packet.id,
      toPlaceId: null,
      reason: "   ",
    }),
  ).toThrow();
});

it("rolls back the projection and command receipt if its movement event cannot be written", async () => {
  const [packet] = await store.db.select().from(s.seedPackets);
  const room = (await listPlaces(store.db, authorize)).places.find(
    (place) => place.kind === "room",
  );
  if (!room) throw new Error("Fixture room missing");
  await store.inspect.unsafe(
    "CREATE FUNCTION reject_test_move() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.kind = 'packet_moved' THEN RAISE EXCEPTION 'fixture event failure'; END IF; RETURN NEW; END $$",
  );
  await store.inspect.unsafe(
    "CREATE TRIGGER reject_test_move BEFORE INSERT ON seed_events FOR EACH ROW EXECUTE FUNCTION reject_test_move()",
  );
  const data = {
    requestId: randomUUID(),
    packetId: packet.id,
    toPlaceId: room.id,
    reason: "Atomic move",
  };
  try {
    await expect(movePacket(store.db, authorize, data)).rejects.toThrow("Seed operation failed");
  } finally {
    await store.inspect.unsafe("DROP TRIGGER reject_test_move ON seed_events");
    await store.inspect.unsafe("DROP FUNCTION reject_test_move()");
  }
  expect((await getPacketPlace(store.db, authorize, packet.id)).placeId).toBeNull();
  const result = await movePacket(store.db, authorize, data);
  expect(result.toPlaceId).toBe(room.id);
});
