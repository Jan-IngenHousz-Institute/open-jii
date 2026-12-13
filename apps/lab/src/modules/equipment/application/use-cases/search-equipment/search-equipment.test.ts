import { afterAll, beforeAll, expect, it } from "vitest";

import { seedDemo } from "../../../../../db/demo-seed.server.ts";
import * as s from "../../../../../db/schema.ts";
import { testDatabase } from "../../../../../testing/database.ts";
import { searchInput } from "../../../core/models/equipment-search.ts";
import { searchEquipment } from "./search-equipment.server.ts";

let store: Awaited<ReturnType<typeof testDatabase>>;
beforeAll(async () => {
  store = await testDatabase();
  await seedDemo(store.db);
});
afterAll(async () => {
  await store?.dispose();
});
it("finds assets by tag or serial, people, locations and requests with bounded results", async () => {
  const byTag = await searchEquipment(store.db, "amb-0001");
  expect(byTag.assets.map((row) => row.assetTag)).toEqual(["AMB-0001"]);
  const bySerial = await searchEquipment(store.db, byTag.assets[0].serialNumber.toLowerCase());
  expect(bySerial.assets.map((row) => row.assetTag)).toContain("AMB-0001");
  expect((await searchEquipment(store.db, "AMB")).assets).toHaveLength(5);
  const byPerson = await searchEquipment(store.db, "alex");
  expect(byPerson.people[0].name).toBe("Alex Researcher (demo)");
  expect(byPerson.requests[0].requesterName).toBe("Alex Researcher (demo)");
  expect((await searchEquipment(store.db, "physiology")).locations[0].name).toBe(
    "Plant physiology lab",
  );
  const request = (await searchEquipment(store.db, "multispeq")).requests[0];
  expect(request.typeName).toBe("MultispeQ");
  expect((await searchEquipment(store.db, request.id)).requests[0].id).toBe(request.id);
});
it("treats %, _ and backslash literally and validates query bounds", async () => {
  await store.db.insert(s.locations).values([
    {
      name: "Percent % room",
      address: "literal wildcard test",
      kind: "storage",
    },
    {
      name: "Under_score room",
      address: "literal wildcard test",
      kind: "storage",
    },
    {
      name: "Back\\slash room",
      address: "literal wildcard test",
      kind: "storage",
    },
  ]);
  for (const [query, name] of [
    ["% room", "Percent % room"],
    ["_score", "Under_score room"],
    ["\\slash", "Back\\slash room"],
  ]) {
    expect((await searchEquipment(store.db, query)).locations.map((row) => row.name)).toEqual([
      name,
    ]);
  }
  expect(searchInput.parse({ query: "  AMB  " })).toEqual({ query: "AMB" });
  for (const query of ["", "a", "  ", "a".repeat(101)])
    expect(searchInput.safeParse({ query }).success).toBe(false);
});
