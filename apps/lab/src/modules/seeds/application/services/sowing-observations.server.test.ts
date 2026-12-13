import { and, eq } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";

import * as s from "../../../../db/schema.ts";
import { testDatabase } from "../../../../testing/database.ts";
import { observationCompatibilityKey } from "../../core/rules/observation-compatibility.ts";
import { cancelSowing } from "../use-cases/cancel-sowing/cancel-sowing.server.ts";
import { confirmSowings } from "../use-cases/confirm-sowings/confirm-sowings.server.ts";
import { createTrial } from "../use-cases/create-trial/create-trial.server.ts";
import { getSowingObservations } from "../use-cases/get-sowing-observations/get-sowing-observations.server.ts";
import { getTrialDetails } from "../use-cases/get-trial-details/get-trial-details.server.ts";
import { listLotObservations } from "../use-cases/list-lot-observations/list-lot-observations.server.ts";
import { listObservationTypes } from "../use-cases/list-observation-types/list-observation-types.server.ts";
import { recordObservation } from "../use-cases/record-observation/record-observation.server.ts";
import { saveObservationType } from "../use-cases/save-observation-type/save-observation-type.server.ts";
import { saveSowingDraft } from "../use-cases/save-sowing-draft/save-sowing-draft.server.ts";
import {
  currentNumericObservations,
  currentObservationPredicate,
} from "./observation-filter.server.ts";
import { seedAuthorization } from "./seed-authorization.server.ts";
import { readSeedSowingObservations } from "./sowing-observations.server.ts";

let store: Awaited<ReturnType<typeof testDatabase>>;
let authorize: ReturnType<typeof seedAuthorization>;
const actor = { id: "sowing-observer", accessStatus: "approved" };
beforeAll(async () => {
  store = await testDatabase(4, true);
  await store.db.insert(s.user).values({
    ...actor,
    role: "admin",
    name: "Synthetic observer",
    email: "sowing@example.invalid",
  });
  authorize = seedAuthorization(
    store.db,
    async () => actor,
    () => ({
      SEEDS_PILOT: JSON.stringify({
        organizationId: "1beb5413-3b39-4d16-81b9-87ea686dfb45",
        userIds: [actor.id],
      }),
    }),
  );
});
afterAll(async () => {
  await store?.dispose();
});
async function fixture() {
  const scope = await authorize.read();
  const owned = {
    organizationId: scope.organizationId,
    collectionId: scope.collectionId,
    actorId: actor.id,
  };
  const [lot] = await store.db
    .insert(s.seedLots)
    .values({ ...owned, code: randomUUID() })
    .returning();
  const [packet] = await store.db
    .insert(s.seedPackets)
    .values({
      ...owned,
      lotId: lot.id,
      code: randomUUID(),
      labelCode: `S${randomUUID().replaceAll("-", "").slice(0, 8).toUpperCase()}`,
      stockUnit: "seeds",
      balance: "100",
    })
    .returning();
  const { trialId } = await createTrial(store.db, authorize, {
    requestId: randomUUID(),
    name: "Synthetic trial",
    season: "Spring",
    site: "Local",
    experimentReference: null,
  });
  const draft = await saveSowingDraft(store.db, authorize, {
    requestId: randomUUID(),
    trialId,
    draftId: null,
    version: null,
    identifier: " 001 ",
    replicate: "01",
    packetId: packet.id,
    amount: "10",
    unit: "seeds",
    sownOn: "2027-03-01",
  });
  return { scope, owned, lot, packet, trialId, draft };
}
async function confirmed() {
  const f = await fixture();
  await confirmSowings(store.db, authorize, {
    requestId: randomUUID(),
    trialId: f.trialId,
    drafts: [{ draftId: f.draft.draftId, version: f.draft.version }],
  });
  const { sowing } = (await getTrialDetails(store.db, authorize, f.trialId)).sowings[0];
  return { ...f, sowing };
}
const input = (sowingId: string) => ({
  requestId: randomUUID(),
  sowingId,
  definitionVersionId: "germination",
  observedDate: "2027-03-15",
  method: "Synthetic emergence count",
  value: { tested: 10, germinated: 8 },
});
it("records and replays confirmed-sowing facts with scoped metadata, no stock change or lot roll-up", async () => {
  const f = await confirmed();
  const data = input(f.sowing.id);
  const saved = await recordObservation(store.db, authorize, data);
  expect(await recordObservation(store.db, authorize, data)).toEqual(saved);
  const result = await getSowingObservations(store.db, authorize, f.sowing.id);
  expect(result.target).toMatchObject({
    sowingId: f.sowing.id,
    plotId: f.draft.plotId,
    trialId: f.trialId,
    identifier: " 001 ",
    replicate: "01",
    sownOn: "2027-03-01",
    cancelled: false,
  });
  expect(result.observations).toHaveLength(1);
  expect(result.observations[0]).toMatchObject({
    id: saved.id,
    sowingId: f.sowing.id,
    lotId: null,
    numericValue: "80.0000000000",
    actorName: "Synthetic observer",
  });
  expect(await listLotObservations(store.db, authorize, f.lot.id)).toHaveLength(0);
  expect(await currentNumericObservations(store.db, f.scope)).toHaveLength(0);
  const type = (await listObservationTypes(store.db, authorize)).find(
    (t) => t.builtinKey === "germination",
  );
  if (!type) throw new Error("Missing germination");
  expect(
    await store.db
      .select()
      .from(s.seedLots)
      .where(
        and(
          eq(s.seedLots.id, f.lot.id),
          currentObservationPredicate(f.scope, {
            typeId: type.typeId,
            compatibilityKey: observationCompatibilityKey(type),
            min: "70",
          }),
        ),
      ),
  ).toHaveLength(0);
  expect(
    (await store.db.select().from(s.seedPackets).where(eq(s.seedPackets.id, f.packet.id)))[0]
      .balance,
  ).toBe("90.000");
  const [event] =
    await store.client`select lot_id,payload from seed_events where payload->>'observationId'=${saved.id}`;
  expect(event).toMatchObject({
    lot_id: null,
    payload: { sowingId: f.sowing.id, observationId: saved.id },
  });
  const text = JSON.stringify(result);
  for (const field of ["actorId", "organizationId", "collectionId"])
    expect(text).not.toContain(`"${field}"`);
});
it("retains observations on cancellation, accepts new ones and keeps a resowing independent", async () => {
  const f = await confirmed();
  const first = await recordObservation(store.db, authorize, input(f.sowing.id));
  await cancelSowing(store.db, authorize, {
    requestId: randomUUID(),
    sowingId: f.sowing.id,
    returnedAmount: "0",
    reason: "Synthetic cancellation",
  });
  await recordObservation(store.db, authorize, input(f.sowing.id));
  const result = await getSowingObservations(store.db, authorize, f.sowing.id);
  expect(result.target.cancelled).toBe(true);
  expect(result.observations.map((o) => o.id)).toContain(first.id);
  expect(result.observations).toHaveLength(2);
  const draft = await saveSowingDraft(store.db, authorize, {
    requestId: randomUUID(),
    trialId: f.trialId,
    draftId: null,
    version: null,
    identifier: " 001 ",
    replicate: "01",
    packetId: f.packet.id,
    amount: "5",
    unit: "seeds",
    sownOn: "2027-04-01",
  });
  await confirmSowings(store.db, authorize, {
    requestId: randomUUID(),
    trialId: f.trialId,
    drafts: [{ draftId: draft.draftId, version: draft.version }],
  });
  const fresh = (await getTrialDetails(store.db, authorize, f.trialId)).sowings.find(
    (r) => r.sowing.id !== f.sowing.id,
  );
  if (!fresh) throw new Error("Missing resowing");
  expect(
    (await getSowingObservations(store.db, authorize, fresh.sowing.id)).observations,
  ).toHaveLength(0);
});
it("keeps correction chains on their sowing and original version", async () => {
  const f = await confirmed();
  const first = await recordObservation(store.db, authorize, input(f.sowing.id));
  const original = (await getSowingObservations(store.db, authorize, f.sowing.id)).observations[0];
  const corrected = await recordObservation(store.db, authorize, {
    ...input(f.sowing.id),
    definitionVersionId: original.definitionVersionId,
    correctsId: first.id,
    reason: "Recount",
    value: { tested: 10, germinated: 9 },
  });
  expect((await getSowingObservations(store.db, authorize, f.sowing.id)).observations).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ id: first.id }),
      expect.objectContaining({
        id: corrected.id,
        correctsId: first.id,
        reason: "Recount",
        numericValue: "90.0000000000",
      }),
    ]),
  );
  await expect(
    recordObservation(store.db, authorize, {
      ...input(f.sowing.id),
      definitionVersionId: original.definitionVersionId,
      correctsId: first.id,
      reason: "Again",
    }),
  ).rejects.toThrow("already corrected");
  const other = await confirmed();
  await expect(
    recordObservation(store.db, authorize, {
      ...input(other.sowing.id),
      definitionVersionId: original.definitionVersionId,
      correctsId: corrected.id,
      reason: "Wrong sowing",
    }),
  ).rejects.toThrow("not found");
  await expect(
    recordObservation(store.db, authorize, {
      ...input(f.sowing.id),
      sowingId: undefined,
      lotId: f.lot.id,
      definitionVersionId: original.definitionVersionId,
      correctsId: corrected.id,
      reason: "Wrong target kind",
    }),
  ).rejects.toThrow("not found");
});
it("rejects drafts, plots, absent/foreign targets, forged scope and ambiguous targets", async () => {
  const f = await fixture();
  const [foreignCollection] = await store.db
    .insert(s.seedCollections)
    .values({ organizationId: "sowing-other-org", name: "Other" })
    .returning();
  const foreignAuth = seedAuthorization(
    store.db,
    async () => actor,
    () => ({
      SEEDS_PILOT: JSON.stringify({
        organizationId: foreignCollection.organizationId,
        userIds: [actor.id],
      }),
    }),
  );
  const valid = await confirmed();
  for (const id of [f.draft.draftId, f.draft.plotId, randomUUID()]) {
    await expect(recordObservation(store.db, authorize, input(id))).rejects.toThrow("not found");
    await expect(getSowingObservations(store.db, authorize, id)).rejects.toThrow("not found");
  }
  await expect(recordObservation(store.db, foreignAuth, input(valid.sowing.id))).rejects.toThrow(
    "not found",
  );
  await expect(getSowingObservations(store.db, foreignAuth, valid.sowing.id)).rejects.toThrow(
    "not found",
  );
  await expect(
    recordObservation(store.db, authorize, {
      ...input(valid.sowing.id),
      lotId: valid.lot.id,
    }),
  ).rejects.toThrow();
  await expect(
    recordObservation(store.db, authorize, {
      ...input(valid.sowing.id),
      sowingId: undefined,
    }),
  ).rejects.toThrow();
  await expect(
    recordObservation(store.db, authorize, {
      ...input(valid.sowing.id),
      collectionId: valid.scope.collectionId,
    }),
  ).rejects.toThrow();
});
it("enforces target XOR, scoped confirmed-sowing FKs and correction target/version for runtime SQL", async () => {
  const f = await confirmed();
  const result = await recordObservation(store.db, authorize, input(f.sowing.id));
  const [saved] = await store.db
    .select()
    .from(s.seedObservations)
    .where(eq(s.seedObservations.id, result.id));
  const { id: _, sequence: __, createdAt: ___, ...fact } = saved;
  for (const invalid of [
    { ...fact, lotId: f.lot.id },
    { ...fact, sowingId: null },
    { ...fact, sowingId: f.draft.draftId },
    { ...fact, sowingId: f.draft.plotId },
  ])
    await expect(store.db.insert(s.seedObservations).values(invalid)).rejects.toThrow();
  const other = await confirmed();
  await expect(
    store.db.insert(s.seedObservations).values({
      ...fact,
      sowingId: other.sowing.id,
      correctsId: saved.id,
      reason: "Cross sowing",
    }),
  ).rejects.toThrow();
  await expect(
    store.db.insert(s.seedObservations).values({
      ...fact,
      lotId: f.lot.id,
      sowingId: null,
      correctsId: saved.id,
      reason: "Cross target",
    }),
  ).rejects.toThrow();
  await expect(
    store.client`update seed_observations set sowing_id=${other.sowing.id} where id=${saved.id}`,
  ).rejects.toMatchObject({ code: "42501" });
  await expect(
    store.inspect`update seed_observations set sowing_id=${other.sowing.id} where id=${saved.id}`,
  ).rejects.toThrow("append-only");
});

it("keeps historical definition versions for sowing corrections and rejects version replacement in SQL", async () => {
  const f = await confirmed();
  const { id: typeId } = await saveObservationType(store.db, authorize, {
    requestId: randomUUID(),
    definition: {
      name: "Height",
      valueKind: "number",
      unit: "cm",
      min: "0",
      max: "100",
    },
  });
  const originalType = (await listObservationTypes(store.db, authorize)).find(
    (t) => t.typeId === typeId,
  );
  if (!originalType) throw new Error("Missing type");
  const data = {
    ...input(f.sowing.id),
    definitionVersionId: originalType.id,
    value: "2.5",
  };
  const first = await recordObservation(store.db, authorize, data);
  await saveObservationType(store.db, authorize, {
    requestId: randomUUID(),
    typeId,
    expectedVersionId: originalType.id,
    definition: {
      name: "Height revised",
      valueKind: "number",
      unit: "mm",
      min: "0",
      max: "1000",
    },
  });
  const revised = (await listObservationTypes(store.db, authorize)).find(
    (t) => t.typeId === typeId,
  );
  if (!revised) throw new Error("Missing revised type");
  await expect(
    recordObservation(store.db, authorize, {
      ...data,
      requestId: randomUUID(),
    }),
  ).rejects.toThrow("Definition changed");

  const [fact] = await store.db
    .select()
    .from(s.seedObservations)
    .where(eq(s.seedObservations.id, first.id));
  const { id: _, sequence: __, createdAt: ___, ...rest } = fact;
  await expect(
    store.db.insert(s.seedObservations).values({
      ...rest,
      definitionVersionId: revised.id,
      correctsId: first.id,
      reason: "Wrong version",
    }),
  ).rejects.toThrow();
  await recordObservation(store.db, authorize, {
    ...data,
    requestId: randomUUID(),
    correctsId: first.id,
    reason: "Recount",
    value: "3",
  });
  expect(
    (await getSowingObservations(store.db, authorize, f.sowing.id)).observations.every(
      (o) => o.definition.unit === "cm",
    ),
  ).toBe(true);
});
it("exports a bounded scoped snapshot with cancellation metadata and empty confirmed sowings", async () => {
  const first = await confirmed(),
    second = await confirmed();
  await recordObservation(store.db, authorize, input(first.sowing.id));
  await cancelSowing(store.db, authorize, {
    requestId: randomUUID(),
    sowingId: first.sowing.id,
    returnedAmount: "0",
    reason: "Cancelled for metadata test",
  });
  const result = await readSeedSowingObservations(store.db, first.scope, [
    first.sowing.id,
    second.sowing.id,
  ]);
  expect(result.find((r) => r.target.sowingId === first.sowing.id)).toMatchObject({
    target: { cancelled: true },
    observations: [expect.objectContaining({ sowingId: first.sowing.id })],
  });
  expect(result.find((r) => r.target.sowingId === second.sowing.id)).toMatchObject({
    target: { cancelled: false },
    observations: [],
  });
  expect(await readSeedSowingObservations(store.db, first.scope, [])).toEqual([]);
  await expect(
    readSeedSowingObservations(store.db, first.scope, [first.sowing.id, randomUUID()]),
  ).rejects.toThrow("not found");
  await expect(
    readSeedSowingObservations(store.db, first.scope, [first.sowing.id, first.sowing.id]),
  ).rejects.toThrow("each sowing once");
  await expect(
    readSeedSowingObservations(
      store.db,
      first.scope,
      Array.from({ length: 201 }, () => randomUUID()),
    ),
  ).rejects.toThrow();
});
