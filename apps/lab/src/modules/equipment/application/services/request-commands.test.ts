import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, expect, it } from "vitest";

import * as s from "../../../../db/schema.ts";
import { testDatabase } from "../../../../testing/database.ts";
import { bootstrapTypes } from "../use-cases/bootstrap-instrument-types/bootstrap-instrument-types.server.ts";
import { availableCapacity } from "../use-cases/read-capacity/read-capacity.server.ts";
import { readRegister } from "../use-cases/read-register/read-register.server.ts";
import { readRequestBoard } from "../use-cases/read-request-board/read-request-board.server.ts";
import { readTimeline } from "../use-cases/read-unit-timeline/read-unit-timeline.server.ts";
import { executeWorkflow } from "./register-workflow.server.ts";
import { executeRequest } from "./request-commands.server.ts";

let store: Awaited<ReturnType<typeof testDatabase>>;
const actor = { id: "request-operator", role: "user" };
const second = { id: "request-decider", role: "user" };
let personId: string;
let locationId: string;
let typeId: string;
let serial = 10;
const at = (days: number) => new Date(Date.now() + days * 86400000).toISOString();
const run = (input: Parameters<typeof executeRequest>[2], who = actor) =>
  executeRequest(store.db, who, input);
const workflow = (input: Parameters<typeof executeWorkflow>[2]) =>
  executeWorkflow(store.db, actor, input);
async function unit(typeKey = "ambyte") {
  const result = await workflow({
    action: "register",
    assets: [
      {
        typeKey,
        serialNumber: `20:6E:F1:00:00:${(++serial).toString(16).padStart(2, "0")}`,
      },
    ],
  });
  return (await store.db.select().from(s.assets).where(eq(s.assets.assetTag, result.tags[0])))[0];
}
async function request(quantity = 1, requestType = typeId) {
  const result = await run({
    action: "createRequest",
    requesterPersonId: personId,
    typeId: requestType,
    quantity,
    locationId,
    startsAt: at(2),
    endsAt: at(7),
  });
  if (!("id" in result)) throw new Error("Expected request identity");
  return (await store.db.select().from(s.requests).where(eq(s.requests.id, result.id)))[0];
}
async function reserve(tag: string, start = 2, end = 7) {
  const result = await run({
    action: "reserve",
    tag,
    personId,
    locationId,
    startsAt: at(start),
    endsAt: at(end),
  });
  if (!("id" in result)) throw new Error("Expected reservation identity");
  return (await store.db.select().from(s.allocations).where(eq(s.allocations.id, result.id)))[0];
}
beforeAll(async () => {
  store = await testDatabase();
  await bootstrapTypes(store.db);
  await store.db.insert(s.user).values(
    [actor, second].map((who) => ({
      ...who,
      name: who.id,
      email: `${who.id}@example.invalid`,
    })),
  );
  const [person] = await store.db
    .insert(s.people)
    .values({ name: "Request scientist" })
    .returning();
  personId = person.id;
  const [place] = await store.db
    .insert(s.locations)
    .values({ name: "Campaign", address: "Field station", kind: "field_site" })
    .returning();
  locationId = place.id;
  const [type] = await store.db.select().from(s.assetTypes).where(eq(s.assetTypes.key, "ambyte"));
  typeId = type.id;
});
afterAll(async () => {
  await store?.dispose();
});
it("refuses reservation fulfilment of an expired request without changing custody or history", async () => {
  const asset = await unit();
  const wanted = await request();
  await run({ action: "decideRequest", id: wanted.id, decision: "approved" });
  await store.db
    .update(s.requests)
    .set({ startsAt: new Date(at(-3)), endsAt: new Date(at(-1)) })
    .where(eq(s.requests.id, wanted.id));
  const planned = await reserve(asset.assetTag);
  const events = await store.db.select().from(s.events);
  await expect(
    run({
      action: "checkoutReservation",
      id: planned.id,
      requestId: wanted.id,
    }),
  ).rejects.toThrow("Request end must be after checkout");
  expect(
    (await store.db.select().from(s.allocations).where(eq(s.allocations.id, planned.id)))[0],
  ).toMatchObject({ status: "planned", requestId: null });
  expect(
    (await store.db.select().from(s.requests).where(eq(s.requests.id, wanted.id)))[0].status,
  ).toBe("approved");
  expect((await store.db.select().from(s.assets).where(eq(s.assets.id, asset.id)))[0].status).toBe(
    "available",
  );
  expect(await store.db.select().from(s.events)).toHaveLength(events.length);
});
it("records member approval/decline and refuses invalid windows without writes", async () => {
  const approved = await request();
  await run({ action: "decideRequest", id: approved.id, decision: "approved" }, second);
  const [row] = await store.db.select().from(s.requests).where(eq(s.requests.id, approved.id));
  expect(row).toMatchObject({ status: "approved", decidedBy: second.id });
  expect(row.decidedAt).not.toBeNull();
  const declined = await request();
  await run({ action: "decideRequest", id: declined.id, decision: "declined" });
  await expect(
    run({ action: "decideRequest", id: declined.id, decision: "approved" }),
  ).rejects.toThrow("open request");
  const before = await store.db.select().from(s.requests);
  await expect(
    run({
      action: "createRequest",
      requesterPersonId: personId,
      typeId,
      quantity: 1,
      locationId,
      startsAt: at(5),
      endsAt: at(2),
    }),
  ).rejects.toThrow("end must follow");
  expect(await store.db.select().from(s.requests)).toHaveLength(before.length);
  expect(
    (await store.db.select().from(s.events)).some(
      (event) => event.kind === "request_approved" && event.actor === second.id,
    ),
  ).toBe(true);
});
it("refuses overlapping reservations with conflict details, allows adjacent windows and audits cancellation", async () => {
  const asset = await unit();
  const first = await reserve(asset.assetTag);
  const events = await readTimeline(store.db, asset.assetTag);
  await expect(reserve(asset.assetTag, 3, 5)).rejects.toThrow("Request scientist");
  expect(await readTimeline(store.db, asset.assetTag)).toHaveLength(events.length);
  if (!first.expectedEndAt) throw new Error("Reservation end is required");
  const result = await run({
    action: "reserve",
    tag: asset.assetTag,
    personId,
    locationId,
    startsAt: first.expectedEndAt.toISOString(),
    endsAt: at(9),
  });
  expect("id" in result).toBe(true);
  await run({ action: "cancelReservation", id: first.id });
  expect(
    (await readTimeline(store.db, asset.assetTag)).some(
      (event) => event.kind === "reservation_cancelled",
    ),
  ).toBe(true);
  expect((await store.db.select().from(s.assets).where(eq(s.assets.id, asset.id)))[0].status).toBe(
    "available",
  );
});
it("converts an existing planned row at early checkout with preserved end and reservation creator", async () => {
  const asset = await unit();
  const planned = await reserve(asset.assetTag);
  await run({ action: "checkoutReservation", id: planned.id }, second);
  const rows = await store.db
    .select()
    .from(s.allocations)
    .where(eq(s.allocations.assetId, asset.id));
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({
    id: planned.id,
    status: "active",
    createdBy: actor.id,
    personId,
    locationId,
  });
  expect(rows[0].startsAt < planned.startsAt).toBe(true);
  expect(rows[0].expectedEndAt).toEqual(planned.expectedEndAt);
  expect(
    (await readTimeline(store.db, asset.assetTag)).some(
      (event) => event.kind === "allocated" && event.actor === second.id,
    ),
  ).toBe(true);
  await expect(run({ action: "cancelReservation", id: planned.id })).rejects.toThrow(
    "planned reservation",
  );
});
it("early checkout refuses expanded custody conflicts and indefinite allocations block later reservations", async () => {
  const asset = await unit();
  const earlier = await reserve(asset.assetTag, 1, 2);
  const later = await reserve(asset.assetTag, 3, 4);
  await expect(run({ action: "checkoutReservation", id: later.id })).rejects.toThrow("conflicts");
  expect(
    (await store.db.select().from(s.allocations).where(eq(s.allocations.id, later.id)))[0].status,
  ).toBe("planned");
  await run({ action: "cancelReservation", id: earlier.id });
  await run({ action: "checkoutReservation", id: later.id });
  const indefinite = await unit();
  await workflow({
    action: "allocate",
    tags: [indefinite.assetTag],
    personId,
    locationId,
  });
  await expect(reserve(indefinite.assetTag, 30, 40)).rejects.toThrow("indefinite return");
});
it("counts requested-type roots, keeps child audit links and prevents delivery from counting twice", async () => {
  const parent = await unit();
  const child = await unit("ambit");
  const other = await unit();
  await workflow({
    action: "attach",
    tag: child.assetTag,
    parentTag: parent.assetTag,
  });
  const wanted = await request(2);
  await run({ action: "decideRequest", id: wanted.id, decision: "approved" });
  const partialDelivery = await workflow({
    action: "allocate",
    tags: [parent.assetTag],
    personId,
    locationId,
    requestId: wanted.id,
  });
  expect(partialDelivery).not.toHaveProperty("fulfilledRequest");
  let board = (await readRequestBoard(store.db)).requests.find((row) => row.id === wanted.id);
  expect(board).toMatchObject({
    status: "approved",
    delivered: 1,
    remaining: 1,
  });
  expect(
    await store.db.select().from(s.allocations).where(eq(s.allocations.requestId, wanted.id)),
  ).toHaveLength(2);
  await workflow({ action: "return", tags: [parent.assetTag] });
  await expect(
    workflow({
      action: "allocate",
      tags: [parent.assetTag],
      personId,
      locationId,
      requestId: wanted.id,
    }),
  ).rejects.toThrow("cannot count twice");
  const fullDelivery = await workflow({
    action: "allocate",
    tags: [other.assetTag],
    personId,
    locationId,
    requestId: wanted.id,
  });
  expect(fullDelivery.fulfilledRequest).toEqual({ id: wanted.id, quantity: 2 });
  board = (await readRequestBoard(store.db)).requests.find((row) => row.id === wanted.id);
  expect(board).toMatchObject({
    status: "fulfilled",
    delivered: 2,
    remaining: 0,
  });
  const linked = await store.db
    .select()
    .from(s.allocations)
    .where(eq(s.allocations.requestId, wanted.id));
  expect(
    linked.every((allocation) => allocation.expectedEndAt?.getTime() === wanted.endsAt.getTime()),
  ).toBe(true);
});
it("refuses wrong-type and excessive fulfilment atomically", async () => {
  const roots = [await unit(), await unit()];
  const wrong = await unit("ambit");
  const wanted = await request();
  await run({ action: "decideRequest", id: wanted.id, decision: "approved" });
  await expect(
    workflow({
      action: "allocate",
      tags: roots.map((root) => root.assetTag),
      personId,
      locationId,
      requestId: wanted.id,
    }),
  ).rejects.toThrow("exceed");
  await expect(
    workflow({
      action: "allocate",
      tags: [wrong.assetTag],
      personId,
      locationId,
      requestId: wanted.id,
    }),
  ).rejects.toThrow("requested instrument type");
  expect(
    await store.db.select().from(s.allocations).where(eq(s.allocations.requestId, wanted.id)),
  ).toHaveLength(0);
  expect(
    (await readRequestBoard(store.db)).requests.find((row) => row.id === wanted.id)?.remaining,
  ).toBe(1);
});
it("planned request rows alone do not deliver, then conversion fulfils using the existing row", async () => {
  const asset = await unit();
  const wanted = await request();
  await run({ action: "decideRequest", id: wanted.id, decision: "approved" });
  const planned = await reserve(asset.assetTag);
  await store.db
    .update(s.allocations)
    .set({ requestId: wanted.id })
    .where(eq(s.allocations.id, planned.id));
  expect(
    (await readRequestBoard(store.db)).requests.find((row) => row.id === wanted.id)?.delivered,
  ).toBe(0);
  await run({ action: "checkoutReservation", id: planned.id });
  expect(
    (await readRequestBoard(store.db)).requests.find((row) => row.id === wanted.id),
  ).toMatchObject({ delivered: 1, remaining: 0, status: "fulfilled" });
  expect(
    await store.db.select().from(s.allocations).where(eq(s.allocations.requestId, wanted.id)),
  ).toHaveLength(1);
});
it("capacity uses distinct unit occupancy and only the remaining approved quantity", async () => {
  const [type] = await store.db
    .insert(s.assetTypes)
    .values({
      key: "capacity-test",
      name: "Capacity fixture",
      labelPrefix: "CPX",
    })
    .returning();
  const units = await Promise.all(Array.from({ length: 5 }, () => unit(type.key)));
  await executeWorkflow(
    store.db,
    { ...actor, role: "admin" },
    { action: "retire", tag: units[3].assetTag, reason: "Retired" },
  );
  await workflow({ action: "lost", tag: units[4].assetTag, reason: "Missing" });
  await workflow({
    action: "allocate",
    tags: [units[0].assetTag],
    personId,
    locationId,
  });
  await reserve(units[1].assetTag, 2, 3);
  await reserve(units[1].assetTag, 4, 5);
  const wanted = await request(2, type.id);
  await run({ action: "decideRequest", id: wanted.id, decision: "approved" });
  const input = {
    typeId: type.id,
    startsAt: wanted.startsAt.toISOString(),
    endsAt: wanted.endsAt.toISOString(),
  };
  expect(await availableCapacity(store.db, input)).toEqual({
    total: 3,
    occupied: 2,
    committed: 2,
    available: -1,
  });
  await workflow({
    action: "allocate",
    tags: [units[2].assetTag],
    personId,
    locationId,
    requestId: wanted.id,
  });
  expect(await availableCapacity(store.db, input)).toEqual({
    total: 3,
    occupied: 3,
    committed: 1,
    available: -1,
  });
  await workflow({ action: "return", tags: [units[2].assetTag] });
  expect(await availableCapacity(store.db, input)).toEqual({
    total: 3,
    occupied: 2,
    committed: 1,
    available: 0,
  });
  await run({ action: "decideRequest", id: wanted.id, decision: "cancelled" });
  expect((await availableCapacity(store.db, input)).committed).toBe(0);
});
it("concurrent overlapping reservations have one winner and expired checkout leaves the row unchanged", async () => {
  const asset = await unit();
  const results = await Promise.allSettled([reserve(asset.assetTag), reserve(asset.assetTag)]);
  expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
  const [planned] = await store.db
    .select()
    .from(s.allocations)
    .where(and(eq(s.allocations.assetId, asset.id), eq(s.allocations.status, "planned")));
  await store.db
    .update(s.allocations)
    .set({
      startsAt: new Date(Date.now() - 2 * 86400000),
      expectedEndAt: new Date(Date.now() - 86400000),
    })
    .where(eq(s.allocations.id, planned.id));
  await expect(run({ action: "checkoutReservation", id: planned.id })).rejects.toThrow(
    "after checkout",
  );
  expect(
    (await store.db.select().from(s.allocations).where(eq(s.allocations.id, planned.id)))[0].status,
  ).toBe("planned");
});
it("an overdue active allocation puts a begun planned reservation at risk until Return", async () => {
  const asset = await unit();
  const now = Date.now();
  await store.db.insert(s.allocations).values([
    {
      assetId: asset.id,
      personId,
      locationId,
      startsAt: new Date(now - 3 * 86400000),
      expectedEndAt: new Date(now - 86400000),
      status: "active",
      createdBy: actor.id,
    },
    {
      assetId: asset.id,
      personId,
      locationId,
      startsAt: new Date(now - 3600000),
      expectedEndAt: new Date(now + 86400000),
      status: "planned",
      createdBy: actor.id,
    },
  ]);
  await store.db.update(s.assets).set({ status: "deployed" }).where(eq(s.assets.id, asset.id));
  expect(
    (await readRegister(store.db)).assets.find((unit) => unit.id === asset.id)?.attention,
  ).toContain("Reservation at risk");
  await workflow({ action: "return", tags: [asset.assetTag] });
  expect(
    (await readRegister(store.db)).assets.find((unit) => unit.id === asset.id)?.attention,
  ).not.toContain("Reservation at risk");
});
it("unfulfilled near-term requests need attention and expired fulfilment leaves no custody", async () => {
  const wanted = await request();
  expect(
    (await readRequestBoard(store.db)).requests.find((row) => row.id === wanted.id)?.startingSoon,
  ).toBe(true);
  expect(
    (await readRequestBoard(store.db, new Date(Date.now() - 5 * 86400000))).requests.find(
      (row) => row.id === wanted.id,
    )?.startingSoon,
  ).toBe(false);
  await run({ action: "decideRequest", id: wanted.id, decision: "approved" });
  await store.db
    .update(s.requests)
    .set({
      startsAt: new Date(Date.now() - 3 * 86400000),
      endsAt: new Date(Date.now() - 86400000),
    })
    .where(eq(s.requests.id, wanted.id));
  const asset = await unit();
  await expect(
    workflow({
      action: "allocate",
      tags: [asset.assetTag],
      personId,
      locationId,
      requestId: wanted.id,
    }),
  ).rejects.toThrow("after checkout");
  expect(
    await store.db.select().from(s.allocations).where(eq(s.allocations.assetId, asset.id)),
  ).toHaveLength(0);
  expect(
    (await readRequestBoard(store.db)).requests.find((row) => row.id === wanted.id)?.startingSoon,
  ).toBe(false);
  await expect(
    executeRequest(
      store.db,
      { id: actor.id, role: null },
      { action: "decideRequest", id: wanted.id, decision: "cancelled" },
    ),
  ).rejects.toThrow("user access");
});
