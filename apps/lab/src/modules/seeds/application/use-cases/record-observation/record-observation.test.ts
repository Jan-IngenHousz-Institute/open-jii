import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";

import { domainTransaction } from "../../../../../common/transaction.server.ts";
import * as s from "../../../../../db/schema.ts";
import { testDatabase } from "../../../../../testing/database.ts";
import {
  assertSeedPrivacyReview,
  personalSeedActions,
  redactSeedActors,
} from "../../../../privacy/infrastructure/repositories/seeds-privacy.repository.server.ts";
import { observationCompatibilityKey } from "../../../core/rules/observation-compatibility.ts";
import { seedWhere } from "../../../infrastructure/repositories/seed-scope.server.ts";
import {
  currentNumericObservations,
  currentObservationPredicate,
} from "../../services/observation-filter.server.ts";
import { seedAuthorization } from "../../services/seed-authorization.server.ts";
import { listLotObservations } from "../list-lot-observations/list-lot-observations.server.ts";
import { listObservationTypes } from "../list-observation-types/list-observation-types.server.ts";
import { saveObservationType } from "../save-observation-type/save-observation-type.server.ts";
import { recordObservation } from "./record-observation.server.ts";

let store: Awaited<ReturnType<typeof testDatabase>>;
let authorize: ReturnType<typeof seedAuthorization>;
const actor = { id: "observation-pilot", accessStatus: "approved" };
const env = {
  SEEDS_PILOT: JSON.stringify({
    organizationId: "1beb5413-3b39-4d16-81b9-87ea686dfb45",
    userIds: [actor.id],
  }),
};
beforeAll(async () => {
  store = await testDatabase(4, true);
  await store.db.insert(s.user).values({
    ...actor,
    role: "admin",
    name: "Demo observer",
    email: "observations@example.invalid",
  });
  authorize = seedAuthorization(
    store.db,
    async () => actor,
    () => env,
  );
});
afterAll(async () => {
  await store?.dispose();
});
async function lot() {
  const scope = await authorize.read();
  const [row] = await store.db
    .insert(s.seedLots)
    .values({
      organizationId: scope.organizationId,
      collectionId: scope.collectionId,
      actorId: actor.id,
      code: randomUUID(),
    })
    .returning();
  return row;
}
async function numericType() {
  const result = await saveObservationType(store.db, authorize, {
    requestId: randomUUID(),
    definition: {
      name: "Mass",
      valueKind: "number",
      unit: "g",
      min: "0",
      max: "10",
    },
  });
  const type = (await listObservationTypes(store.db, authorize)).find(
    (type) => type.typeId === result.id,
  );
  if (!type) throw new Error("Missing created type");
  return type;
}
function input(
  lotId: string,
  definitionVersionId = "germination",
  value: unknown = { tested: 100, germinated: 86 },
) {
  return {
    requestId: randomUUID(),
    lotId,
    definitionVersionId,
    observedDate: "2026-11-12",
    method: "Paper towel test",
    value,
  };
}
it("ships germination without defining it and records counts without changing stock", async () => {
  const row = await lot();
  const scope = await authorize.read();
  const [packet] = await store.db
    .insert(s.seedPackets)
    .values({
      organizationId: scope.organizationId,
      collectionId: scope.collectionId,
      actorId: actor.id,
      lotId: row.id,
      code: randomUUID(),
      labelCode: "S12345678",
      stockUnit: "seeds",
      balance: "1000",
    })
    .returning();
  const data = input(row.id);
  const saved = await recordObservation(store.db, authorize, data);
  const [observation] = await listLotObservations(store.db, authorize, row.id);
  expect(observation.id).toBe(saved.id);
  expect(observation.value).toEqual(data.value);
  expect(observation.numericValue).toBe("86.0000000000");
  expect(observation.definition.name).toBe("Germination");
  expect(
    (await store.db.select().from(s.seedPackets).where(eq(s.seedPackets.id, packet.id)))[0].balance,
  ).toBe("1000.000");
  expect(
    (await listObservationTypes(store.db, authorize)).filter(
      (type) => type.builtinKey === "germination",
    ),
  ).toHaveLength(1);
});
it("replays identical command input once and rejects a key reused with different input", async () => {
  const row = await lot();
  const data = input(row.id);
  const results = await Promise.all([
    recordObservation(store.db, authorize, data),
    recordObservation(store.db, authorize, data),
  ]);
  expect(results[0]).toEqual(results[1]);
  expect(await listLotObservations(store.db, authorize, row.id)).toHaveLength(1);
  await expect(
    recordObservation(store.db, authorize, {
      ...data,
      method: "Different",
    }),
  ).rejects.toThrow("request id");
});
it("snapshots definitions, rejects stale editors and leaves old meaning unchanged", async () => {
  const row = await lot();
  const type = await numericType();
  await recordObservation(store.db, authorize, input(row.id, type.id, "1.25"));
  await saveObservationType(store.db, authorize, {
    requestId: randomUUID(),
    typeId: type.typeId,
    expectedVersionId: type.id,
    definition: {
      name: "Mass renamed",
      valueKind: "number",
      unit: "mg",
      min: "0",
      max: "10000",
    },
  });
  await expect(recordObservation(store.db, authorize, input(row.id, type.id, "2"))).rejects.toThrow(
    "Definition changed",
  );
  await expect(
    saveObservationType(store.db, authorize, {
      requestId: randomUUID(),
      typeId: type.typeId,
      expectedVersionId: type.id,
      definition: { name: "Stale", valueKind: "number" },
    }),
  ).rejects.toThrow("Definition changed");
  const [observation] = await listLotObservations(store.db, authorize, row.id);
  expect(observation.definition.name).toBe("Mass");
  expect(observation.definition.unit).toBe("g");
  expect(observation.value).toBe("1.25");
});
it("retains originals and correction chains with actor, reason and the original definition", async () => {
  const row = await lot();
  const type = await numericType();
  const first = await recordObservation(store.db, authorize, input(row.id, type.id, "9"));
  const corrected = await recordObservation(store.db, authorize, {
    ...input(row.id, type.id, "2"),
    correctsId: first.id,
    reason: "Transcription error",
  });
  await expect(
    recordObservation(store.db, authorize, {
      ...input(row.id, type.id, "3"),
      correctsId: first.id,
      reason: "Another change",
    }),
  ).rejects.toThrow("already corrected");
  const rows = await listLotObservations(store.db, authorize, row.id);
  expect(rows).toHaveLength(2);
  expect(rows.find((item) => item.id === first.id)?.value).toBe("9");
  expect(rows.find((item) => item.id === corrected.id)).toMatchObject({
    actorName: "Demo observer",
    reason: "Transcription error",
    correctsId: first.id,
    value: "2",
  });
  const third = await recordObservation(store.db, authorize, {
    ...input(row.id, type.id, "3"),
    correctsId: corrected.id,
    reason: "Reviewed",
  });
  const scope = await authorize.read();
  expect(
    (await currentNumericObservations(store.db, scope)).find((item) => item.lotId === row.id)
      ?.observationId,
  ).toBe(third.id);
  await expect(
    recordObservation(store.db, authorize, {
      ...input(row.id, type.id, "4"),
      correctsId: third.id,
    }),
  ).rejects.toThrow();
});
it("chooses latest effective observation before numeric range or compatibility and preserves exact projection", async () => {
  const row = await lot();
  const type = await numericType();
  const key = observationCompatibilityKey(type);
  const scope = await authorize.read();
  const matches = () =>
    store.db
      .select()
      .from(s.seedLots)
      .where(
        and(
          seedWhere(scope, s.seedLots, eq(s.seedLots.id, row.id)),
          currentObservationPredicate(scope, {
            typeId: type.typeId,
            compatibilityKey: key,
            min: "8",
          }),
        ),
      );
  await recordObservation(store.db, authorize, {
    ...input(row.id, type.id, "9"),
    observedDate: "2026-11-10",
  });
  expect(await matches()).toHaveLength(1);
  await recordObservation(store.db, authorize, {
    ...input(row.id, type.id, "2"),
    observedDate: "2026-11-11",
  });
  expect(await matches()).toHaveLength(0);
  const versioned = await saveObservationType(store.db, authorize, {
    requestId: randomUUID(),
    typeId: type.typeId,
    expectedVersionId: type.id,
    definition: { name: "Mass", valueKind: "number", unit: "mg" },
  });
  const next = (await listObservationTypes(store.db, authorize)).find(
    (item) => item.typeId === versioned.id,
  );
  if (!next) throw new Error("Missing type");
  await recordObservation(store.db, authorize, input(row.id, next.id, "9.1234567891"));
  expect(await matches()).toHaveLength(0);
  const projection = (await currentNumericObservations(store.db, scope)).find(
    (item) => item.lotId === row.id,
  );
  if (!projection) throw new Error("Missing projection");
  expect(projection).toMatchObject({
    numericValue: "9.1234567891",
    observedDate: "2026-11-12",
    definitionVersionId: next.id,
    unit: "mg",
    compatibilityKey: observationCompatibilityKey(next),
  });
  const tie = await recordObservation(store.db, authorize, input(row.id, next.id, "1"));
  expect(
    (await currentNumericObservations(store.db, scope)).find((item) => item.lotId === row.id)
      ?.observationId,
  ).toBe(tie.id);
});
it("returns the same absent response for unknown and wrong-owner ids and rejects forged scope", async () => {
  const [other] = await store.db
    .insert(s.seedCollections)
    .values({ organizationId: "observation-other", name: "Other" })
    .returning();
  const [foreign] = await store.db
    .insert(s.seedLots)
    .values({
      organizationId: other.organizationId,
      collectionId: other.id,
      actorId: actor.id,
      code: "foreign",
    })
    .returning();
  for (const id of [foreign.id, randomUUID()]) {
    await expect(listLotObservations(store.db, authorize, id)).rejects.toThrow(
      "Seed record was not found",
    );
    await expect(recordObservation(store.db, authorize, input(id))).rejects.toThrow(
      "Seed record was not found",
    );
  }
  const row = await lot();
  await expect(
    recordObservation(store.db, authorize, {
      ...input(row.id),
      organizationId: other.organizationId,
    }),
  ).rejects.toThrow();
  const closedAuthorization = seedAuthorization(
    store.db,
    async () => actor,
    () => ({}),
  );
  await expect(listObservationTypes(store.db, closedAuthorization)).rejects.toThrow(
    "Seeds are unavailable",
  );
  await expect(recordObservation(store.db, closedAuthorization, input(row.id))).rejects.toThrow(
    "Seeds are unavailable",
  );
});
it("defends typed values and numeric projections at the database boundary", async () => {
  const row = await lot();
  const type = await numericType();
  const scope = await authorize.read();
  const data = {
    organizationId: scope.organizationId,
    collectionId: scope.collectionId,
    actorId: actor.id,
    lotId: row.id,
    typeId: type.typeId,
    definitionVersionId: type.id,
    method: "Test",
    observedDate: "2026-11-12",
    value: "2",
    numericValue: "9",
  };
  await expect(store.db.insert(s.seedObservations).values(data)).rejects.toThrow();
  await expect(
    store.db.insert(s.seedObservations).values({ ...data, value: "20", numericValue: "20" }),
  ).rejects.toThrow();
  await expect(
    store.db.insert(s.seedObservations).values({ ...data, value: false, numericValue: null }),
  ).rejects.toThrow();
});
it("authenticates as runtime and forbids update/delete/truncate of observation history", async () => {
  const [identity] = await store.client`select current_user`;
  expect(identity.current_user).toBe("equipment_runtime");
  for (const table of ["seed_observation_type_versions", "seed_observations"]) {
    const [rights] =
      await store.client`select has_table_privilege(current_user,${table},'UPDATE') as update,has_table_privilege(current_user,${table},'DELETE') as delete`;
    expect(rights).toEqual({ update: false, delete: false });
    for (const command of [
      `update ${table} set actor_id='forged'`,
      `delete from ${table}`,
      `truncate ${table}`,
    ])
      await expect(store.client.unsafe(command)).rejects.toMatchObject({
        code: "42501",
      });
    await expect(
      store.inspect.unsafe(`update ${table} set created_at=clock_timestamp()`),
    ).rejects.toThrow("Seed history is append-only");
  }
});
it("round-trips scalar JSON strings, calendar dates and false without re-parsing", async () => {
  const row = await lot();
  for (const [valueKind, value] of [
    ["text", "1.25"],
    ["text", "false"],
    ["date", "2024-02-29"],
    ["boolean", false],
  ] as const) {
    const saved = await saveObservationType(store.db, authorize, {
      requestId: randomUUID(),
      definition: { name: `Scalar ${valueKind}`, valueKind },
    });
    const type = (await listObservationTypes(store.db, authorize)).find(
      (entry) => entry.typeId === saved.id,
    );
    if (!type) throw new Error("Missing type");
    const result = await recordObservation(store.db, authorize, input(row.id, type.id, value));
    expect(
      (await listLotObservations(store.db, authorize, row.id)).find(
        (entry) => entry.id === result.id,
      )?.value,
    ).toBe(value);
  }
});
it("does not fall back to an older number when the latest version records text", async () => {
  const row = await lot();
  const type = await numericType();
  await recordObservation(store.db, authorize, input(row.id, type.id, "9"));
  await saveObservationType(store.db, authorize, {
    requestId: randomUUID(),
    typeId: type.typeId,
    expectedVersionId: type.id,
    definition: { name: "Mass description", valueKind: "text" },
  });
  const next = (await listObservationTypes(store.db, authorize)).find(
    (entry) => entry.typeId === type.typeId,
  );
  if (!next) throw new Error("Missing version");
  await recordObservation(store.db, authorize, input(row.id, next.id, "No measurement"));
  const scope = await authorize.read();
  expect(
    await store.db
      .select()
      .from(s.seedLots)
      .where(
        and(
          eq(s.seedLots.id, row.id),
          currentObservationPredicate(scope, {
            typeId: type.typeId,
            compatibilityKey: observationCompatibilityKey(type),
            min: "8",
          }),
        ),
      ),
  ).toHaveLength(0);
  expect(
    (await currentNumericObservations(store.db, scope)).some((entry) => entry.lotId === row.id),
  ).toBe(false);
});
it("exports structural actions only and owner redaction preserves observation and definition facts", async () => {
  const row = await lot();
  const type = await numericType();
  await recordObservation(store.db, authorize, input(row.id, type.id, "3"));
  const personal = await personalSeedActions(store.db, actor.id);
  expect(
    personal.actions.find((group) => group.table === "seed_observations")?.records.length,
  ).toBeGreaterThan(0);
  expect(JSON.stringify(personal)).not.toContain("Paper towel test");
  const before = await store.db.select().from(s.seedObservations);
  const versions = await store.db.select().from(s.seedObservationTypeVersions);
  const caseId = randomUUID();
  const tombstone = `erased:${caseId}`;
  await store.db.insert(s.user).values({
    id: tombstone,
    name: "Erased account",
    email: `${caseId}@example.invalid`,
  });
  await store.db.insert(s.privacyRequests).values({
    id: caseId,
    userId: actor.id,
    kind: "erasure",
    status: "approved",
  });
  const owner = drizzle(store.inspect, { schema: s });
  await domainTransaction(owner, async (tx) => {
    await redactSeedActors(tx, actor.id, caseId, tombstone);
  });
  const strip = (rows: typeof before) => rows.map(({ actorId: _, ...rest }) => rest);
  expect(strip(await store.db.select().from(s.seedObservations))).toEqual(strip(before));
  expect(
    (await store.db.select().from(s.seedObservationTypeVersions)).map(
      ({ actorId: _, ...rest }) => rest,
    ),
  ).toEqual(versions.map(({ actorId: _, ...rest }) => rest));
  expect(await store.inspect`select * from privacy_owner.seed_history_redactions`).toHaveLength(0);
  await expect(store.inspect`update seed_observations set actor_id=${actor.id}`).rejects.toThrow(
    "append-only",
  );
});
it("keeps observation value JSON protected for reviewed privacy handling", async () => {
  const row = await lot();
  const saved = await saveObservationType(store.db, authorize, {
    requestId: randomUUID(),
    definition: { name: "Description", valueKind: "text" },
  });
  const type = (await listObservationTypes(store.db, authorize)).find(
    (entry) => entry.typeId === saved.id,
  );
  if (!type) throw new Error("Missing type");
  await recordObservation(store.db, authorize, {
    ...input(row.id, type.id, "Person Sensitive"),
    method: "Test",
  });
  await expect(assertSeedPrivacyReview(store.db, ["Person Sensitive"])).rejects.toThrow(
    "manual review required",
  );
});

it("makes the builtin discriminator immutable for runtime and owner", async () => {
  const row = await lot();
  await recordObservation(store.db, authorize, input(row.id));
  const builtin = (await listObservationTypes(store.db, authorize)).find(
    (type) => type.builtinKey === "germination",
  );
  if (!builtin) throw new Error("Missing provided type");
  for (const client of [store.client, store.inspect])
    await expect(
      client`update seed_observation_types set builtin_key=null where id=${builtin.typeId}`,
    ).rejects.toThrow("Observation builtin key is permanent");
  const custom = await numericType();
  for (const client of [store.client, store.inspect])
    await expect(
      client`update seed_observation_types set builtin_key='germination' where id=${custom.typeId}`,
    ).rejects.toThrow("Observation builtin key is permanent");
});
