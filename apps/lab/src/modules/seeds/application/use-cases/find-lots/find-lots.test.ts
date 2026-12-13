import { eq } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";

import * as s from "../../../../../db/schema.ts";
import { testDatabase } from "../../../../../testing/database.ts";
import { observationCompatibilityKey } from "../../../core/rules/observation-compatibility.ts";
import { seedAuthorization } from "../../services/seed-authorization.server.ts";
import { exportLots } from "../export-lots/export-lots.server.ts";
import { recordObservation } from "../record-observation/record-observation.server.ts";
import { recordStockMovement } from "../record-stock-movement/record-stock-movement.server.ts";
import { registerGenotype } from "../register-genotype/register-genotype.server.ts";
import { registerLot } from "../register-lot/register-lot.server.ts";
import { setLotThreshold } from "../set-lot-threshold/set-lot-threshold.server.ts";
import { findLots } from "./find-lots.server.ts";

let store: Awaited<ReturnType<typeof testDatabase>>;
let authorize: ReturnType<typeof seedAuthorization>;
let other: ReturnType<typeof seedAuthorization>;
let first: { id: string; code: string }, second: { id: string; code: string };
let genotype: { id: string; code: string }, placeId: string, foreignPlaceId: string;
const actor = { id: "finder-member", accessStatus: "approved" };
const environment = {
  SEEDS_PILOT: JSON.stringify({
    organizationId: "1beb5413-3b39-4d16-81b9-87ea686dfb45",
    userIds: [actor.id],
  }),
};
beforeAll(async () => {
  store = await testDatabase(4, true);
  await store.db.insert(s.user).values({
    ...actor,
    name: "Finder member",
    email: "private-finder@example.invalid",
  });
  authorize = seedAuthorization(
    store.db,
    async () => actor,
    () => environment,
  );
  await store.db.insert(s.seedCollections).values({
    organizationId: "foreign-finder-org",
    name: "Foreign collection",
  });
  other = seedAuthorization(
    store.db,
    async () => actor,
    () => ({
      SEEDS_PILOT: JSON.stringify({
        organizationId: "foreign-finder-org",
        userIds: [actor.id],
      }),
    }),
  );
  genotype = await registerGenotype(store.db, authorize, {
    requestId: randomUUID(),
    name: "Example wheat",
    aliases: ["Alias 100%_exact", "Winter alias", "Path\\token"],
  });
  first = await registerLot(store.db, authorize, {
    requestId: randomUUID(),
    genotypeId: genotype.id,
    stockUnit: "grams",
    originTrial: "Trial 01",
    originYear: 2026,
    originSite: " Site A ",
    originPlot: "0007",
  });
  second = await registerLot(store.db, authorize, {
    requestId: randomUUID(),
    stockUnit: "seeds",
    originTrial: "Trial 02",
    originYear: 2025,
    originSite: "Site B",
    originPlot: "0070",
  });
  const scope = await authorize.read();
  const [place] = await store.db
    .insert(s.seedPlaces)
    .values({
      organizationId: scope.organizationId,
      collectionId: scope.collectionId,
      actorId: actor.id,
      name: "Box 01",
      kind: "box",
    })
    .returning();
  placeId = place.id;
  await store.db.update(s.seedPackets).set({ placeId }).where(eq(s.seedPackets.lotId, first.id));
  await store.db.insert(s.seedPackets).values({
    organizationId: scope.organizationId,
    collectionId: scope.collectionId,
    actorId: actor.id,
    lotId: first.id,
    code: "P-FINDER-SECOND",
    labelCode: "SABCDEFGH",
    placeId,
    stockUnit: "grams",
  });
  const foreign = await other.read();
  const [foreignPlace] = await store.db
    .insert(s.seedPlaces)
    .values({
      organizationId: foreign.organizationId,
      collectionId: foreign.collectionId,
      actorId: actor.id,
      name: "private foreign place",
      kind: "room",
    })
    .returning();
  foreignPlaceId = foreignPlace.id;
  await registerLot(store.db, other, {
    requestId: randomUUID(),
    stockUnit: "grams",
    originPlot: "private foreign plot",
  });
});
afterAll(async () => {
  await store?.dispose();
});

it("searches names, aliases, lot codes and literal plot text without LIKE wildcards", async () => {
  for (const q of ["WHEAT", "winter ALIAS", first.code, "0007", "100%_exact", "Path\\token", "\\"])
    expect((await findLots(store.db, authorize, { q })).lots.map((lot) => lot.id)).toEqual([
      first.id,
    ]);
  expect((await findLots(store.db, authorize, { q: "100__exact" })).lots).toEqual([]);
  expect((await findLots(store.db, authorize, { q: "%" })).lots.map((lot) => lot.id)).toEqual([
    first.id,
  ]);
});

it("combines exact filters and retains stored whitespace and leading zeros", async () => {
  const filters = {
    genotype: genotype.id,
    trial: "Trial 01",
    year: 2026,
    site: " Site A ",
    place: placeId,
  };
  const result = await findLots(store.db, authorize, filters);
  expect(result.lots.map((lot) => lot.id)).toEqual([first.id]);
  expect(result.lots[0]).toMatchObject({
    originPlot: "0007",
    originSite: " Site A ",
    storage: ["Box 01"],
  });
  for (const mismatch of [
    { year: 2025 },
    { trial: "Trial 02" },
    { site: "Site A" },
    { place: randomUUID() },
    { place: foreignPlaceId },
  ])
    expect((await findLots(store.db, authorize, { ...filters, ...mismatch })).lots).toEqual([]);
  // Filter choices come from the authorized collection, not the filtered rows.
  expect(result.options.trials).toEqual(["Trial 01", "Trial 02"]);
  expect(result.options.sites).toEqual([" Site A ", "Site B"]);
  expect(result.options.years).toEqual([2026, 2025]);
});

it("exports exactly the filtered lots with formula escaping and headers when empty", async () => {
  const csv = await exportLots(store.db, authorize, { q: "0007" });
  expect(csv).toContain(first.code);
  expect(csv).toContain("0007");
  expect(csv).not.toContain(second.code);
  const empty = await exportLots(store.db, authorize, { q: "absent" });
  expect(empty.trim().split("\n")).toHaveLength(1);
  expect(empty).toContain("lot_code");
  await store.db
    .update(s.seedLots)
    .set({ originPlot: "=FORMULA()" })
    .where(eq(s.seedLots.id, second.id));
  expect(await exportLots(store.db, authorize, { q: "=FORMULA()" })).toContain("'=FORMULA()");
});

it("freshly authorizes every list/export and never projects foreign data or account metadata", async () => {
  const result = await findLots(store.db, authorize, {});
  expect(result.lots).toHaveLength(2);
  for (const value of [
    "private foreign plot",
    "private foreign place",
    "private-finder@example.invalid",
    actor.id,
    "organizationId",
    "collectionId",
    "actorId",
  ])
    expect(JSON.stringify(result)).not.toContain(value);
  expect((await findLots(store.db, other, {})).lots).toHaveLength(1);
  const saved = environment.SEEDS_PILOT;
  environment.SEEDS_PILOT = "";
  try {
    await expect(findLots(store.db, authorize, {})).rejects.toThrow("Seeds are unavailable");
    await expect(exportLots(store.db, authorize, {})).rejects.toThrow("Seeds are unavailable");
  } finally {
    environment.SEEDS_PILOT = saved;
  }
});

it("combines stock/lifecycle with current compatible observation ranges and exports the same selection", async () => {
  const lot = await registerLot(store.db, authorize, {
    requestId: randomUUID(),
    stockUnit: "grams",
    originTrial: "Quantitative trial",
  });
  const [packet] = await store.db
    .select()
    .from(s.seedPackets)
    .where(eq(s.seedPackets.lotId, lot.id));
  await recordStockMovement(store.db, authorize, {
    requestId: randomUUID(),
    packetId: packet.id,
    kind: "receipt",
    amount: "2",
    reason: "Finder opening balance",
  });
  await setLotThreshold(store.db, authorize, {
    requestId: randomUUID(),
    lotId: lot.id,
    threshold: "3",
    reason: "Finder threshold",
  });
  const scope = await authorize.read();
  const owner = {
    organizationId: scope.organizationId,
    collectionId: scope.collectionId,
    actorId: actor.id,
  };
  const [type] = await store.db.insert(s.seedObservationTypes).values(owner).returning();
  const [version] = await store.db
    .insert(s.seedObservationTypeVersions)
    .values({
      ...owner,
      typeId: type.id,
      version: 1,
      name: "Mass",
      valueKind: "number",
      unit: "g",
    })
    .returning();
  await store.db
    .update(s.seedObservationTypes)
    .set({ currentVersionId: version.id })
    .where(eq(s.seedObservationTypes.id, type.id));
  const input = {
    lotId: lot.id,
    definitionVersionId: version.id,
    observedDate: "2026-11-13",
    method: "balance",
  };
  const saved = await recordObservation(store.db, authorize, {
    ...input,
    requestId: randomUUID(),
    value: "85",
  });
  const filters = {
    trial: "Quantitative trial",
    stock: "low" as const,
    lifecycle: "active" as const,
    observation: {
      typeId: type.id,
      compatibilityKey: observationCompatibilityKey({
        valueKind: "number",
        unit: "g",
      }),
      min: "80",
      max: "90",
    },
  };
  expect((await findLots(store.db, authorize, filters)).lots.map((row) => row.id)).toEqual([
    lot.id,
  ]);
  expect(await exportLots(store.db, authorize, filters)).toContain(lot.code);
  expect((await findLots(store.db, authorize, { ...filters, stock: "used_up" })).lots).toEqual([]);
  expect(
    (
      await findLots(store.db, authorize, {
        ...filters,
        lifecycle: "discarded",
      })
    ).lots,
  ).toEqual([]);
  await recordObservation(store.db, authorize, {
    ...input,
    requestId: randomUUID(),
    value: "10",
    correctsId: saved.id,
    reason: "Balance correction",
  });
  expect((await findLots(store.db, authorize, filters)).lots).toEqual([]);
  expect(await exportLots(store.db, authorize, filters)).not.toContain(lot.code);
  expect(
    (
      await findLots(store.db, authorize, {
        ...filters,
        observation: { ...filters.observation, min: "10", max: "10" },
      })
    ).lots.map((row) => row.id),
  ).toEqual([lot.id]);
  const [renamed] = await store.db
    .insert(s.seedObservationTypeVersions)
    .values({
      ...owner,
      typeId: type.id,
      version: 2,
      name: "Renamed mass",
      valueKind: "number",
      unit: "g",
    })
    .returning();
  await store.db
    .update(s.seedObservationTypes)
    .set({ currentVersionId: renamed.id })
    .where(eq(s.seedObservationTypes.id, type.id));
  await recordObservation(store.db, authorize, {
    ...input,
    definitionVersionId: renamed.id,
    requestId: randomUUID(),
    value: "12",
  });
  expect(
    (
      await findLots(store.db, authorize, {
        ...filters,
        observation: { ...filters.observation, min: "12", max: "12" },
      })
    ).lots.map((row) => row.id),
  ).toEqual([lot.id]);
  const [changed] = await store.db
    .insert(s.seedObservationTypeVersions)
    .values({
      ...owner,
      typeId: type.id,
      version: 3,
      name: "Mass",
      valueKind: "number",
      unit: "kg",
    })
    .returning();
  await store.db
    .update(s.seedObservationTypes)
    .set({ currentVersionId: changed.id })
    .where(eq(s.seedObservationTypes.id, type.id));
  await recordObservation(store.db, authorize, {
    ...input,
    definitionVersionId: changed.id,
    requestId: randomUUID(),
    value: "85",
  });
  expect((await findLots(store.db, authorize, filters)).lots).toEqual([]);
  expect(
    (
      await findLots(store.db, authorize, {
        ...filters,
        observation: {
          ...filters.observation,
          compatibilityKey: observationCompatibilityKey({
            valueKind: "number",
            unit: "kg",
          }),
        },
      })
    ).lots.map((row) => row.id),
  ).toEqual([lot.id]);
  const [text] = await store.db
    .insert(s.seedObservationTypeVersions)
    .values({
      ...owner,
      typeId: type.id,
      version: 4,
      name: "Mass note",
      valueKind: "text",
    })
    .returning();
  await store.db
    .update(s.seedObservationTypes)
    .set({ currentVersionId: text.id })
    .where(eq(s.seedObservationTypes.id, type.id));
  await recordObservation(store.db, authorize, {
    ...input,
    definitionVersionId: text.id,
    requestId: randomUUID(),
    value: "No numeric reading",
  });
  expect((await findLots(store.db, authorize, filters)).lots).toEqual([]);
  const result = await findLots(store.db, authorize, {
    trial: "Quantitative trial",
  });
  expect(result.lots[0]).toMatchObject({
    stock: "low",
    balance: "2",
    stockUnit: "grams",
  });
  expect(result.options.observations).toContainEqual({
    typeId: type.id,
    compatibilityKey: filters.observation.compatibilityKey,
    name: "Renamed mass",
    unit: "g",
  });
  for (const field of ["actorId", "organizationId", "collectionId"])
    expect(JSON.stringify(result)).not.toContain(field);
});
it("refuses over 10,000 matching lots for both list and CSV, but allows narrowing and exactly 10,000", async () => {
  const scope = await authorize.read();
  await store.inspect`insert into seed_lots (organization_id,collection_id,actor_id,code,origin_trial) select ${scope.organizationId},${scope.collectionId},${actor.id},'CAP-' || lpad(i::text,5,'0'),'capacity-bound' from generate_series(1,10001) i`;
  for (const read of [
    findLots.bind(undefined, store.db, authorize),
    exportLots.bind(undefined, store.db, authorize),
  ])
    await expect(read({ trial: "capacity-bound" })).rejects.toThrow(
      "Too many results; narrow the filters (maximum 10,000 lots).",
    );
  expect(
    (
      await findLots(store.db, authorize, {
        trial: "capacity-bound",
        stock: "used_up",
      })
    ).lots,
  ).toEqual([]);
  await store.inspect`update seed_lots set status='quarantined' where organization_id=${scope.organizationId} and collection_id=${scope.collectionId} and code='CAP-10001'`;
  expect(
    (
      await findLots(store.db, authorize, {
        trial: "capacity-bound",
        lifecycle: "active",
      })
    ).lots,
  ).toHaveLength(10000);
  expect(
    (
      await exportLots(store.db, authorize, {
        trial: "capacity-bound",
        lifecycle: "active",
      })
    )
      .trim()
      .split("\n"),
  ).toHaveLength(10001);
});
