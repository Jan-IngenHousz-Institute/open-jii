import { parse } from "csv-parse/sync";
import { eq } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";

import * as s from "../../../../../db/schema.ts";
import { testDatabase } from "../../../../../testing/database.ts";
import {
  JII_SEED_ORGANIZATION,
  seedAuthorization,
} from "../../services/seed-authorization.server.ts";
import { cancelSowing } from "../cancel-sowing/cancel-sowing.server.ts";
import { confirmSowings } from "../confirm-sowings/confirm-sowings.server.ts";
import { createTrial } from "../create-trial/create-trial.server.ts";
import { previewMetadataSheet } from "../preview-metadata-sheet/preview-metadata-sheet.server.ts";
import { recordHarvest } from "../record-harvest/record-harvest.server.ts";
import { recordObservation } from "../record-observation/record-observation.server.ts";
import { saveSowingDraft } from "../save-sowing-draft/save-sowing-draft.server.ts";
import { prepareTrialCsv } from "./prepare-trial-csv.server.ts";

let store: Awaited<ReturnType<typeof testDatabase>>;
let auth: ReturnType<typeof seedAuthorization>;
let collectionId: string;
let enabled = true;
const actorId = "csv-private-actor";
beforeAll(async () => {
  store = await testDatabase(4, true);
  await store.db.insert(s.user).values({
    id: actorId,
    name: "PRIVATE AUTHOR",
    email: "csv@example.test",
    accessStatus: "approved",
  });
  collectionId = (await store.db.select().from(s.seedCollections))[0].id;
  auth = seedAuthorization(
    store.db,
    async () => ({ id: actorId, accessStatus: "approved" }),
    () => ({
      SEEDS_PILOT: enabled
        ? JSON.stringify({
            organizationId: JII_SEED_ORGANIZATION,
            userIds: [actorId],
          })
        : "",
    }),
  );
});
afterAll(async () => {
  await store?.dispose();
});
async function fixture() {
  const owner = {
    organizationId: JII_SEED_ORGANIZATION,
    collectionId,
    actorId,
  };
  const [lot] = await store.db
    .insert(s.seedLots)
    .values({
      ...owner,
      code: randomUUID(),
      agreementSummary: "PRIVATE AGREEMENT",
    })
    .returning();
  const [packet] = await store.db
    .insert(s.seedPackets)
    .values({
      ...owner,
      lotId: lot.id,
      code: randomUUID(),
      labelCode: `S${randomUUID().replaceAll("-", "").slice(0, 8).toUpperCase()}`,
      stockUnit: "seeds",
      balance: "10000",
    })
    .returning();
  const { trialId } = await createTrial(store.db, auth, {
    requestId: randomUUID(),
    name: "CSV trial",
    season: "2026",
    site: "Local",
    experimentReference: null,
  });
  return { trialId, packet };
}
async function draft(trialId: string, packetId: string, identifier: string) {
  return saveSowingDraft(store.db, auth, {
    requestId: randomUUID(),
    trialId,
    draftId: null,
    version: null,
    identifier,
    replicate: "01",
    packetId,
    unit: "seeds",
    amount: "1",
    sownOn: "2026-05-01",
  });
}
async function sow(trialId: string, packetId: string, identifier: string) {
  const saved = await draft(trialId, packetId, identifier);
  return (
    await confirmSowings(store.db, auth, {
      requestId: randomUUID(),
      trialId,
      drafts: [{ draftId: saved.draftId, version: saved.version }],
    })
  ).sowingIds[0];
}
const rows = (data: string) =>
  parse<Record<string, string>>(Buffer.from(data, "base64"), { columns: true });
const observe = (sowingId: string) => ({
  requestId: randomUUID(),
  sowingId,
  definitionVersionId: "germination",
  observedDate: "2026-06-01",
  method: '=HYPERLINK("https://example.test")',
  value: { tested: 10, germinated: 8 },
});
it("exports every sowing/harvest and original/corrected observation with exact keys, cancellation and no private fields", async () => {
  const f = await fixture();
  const first = await sow(f.trialId, f.packet.id, " 001 ");
  await recordHarvest(store.db, auth, {
    requestId: randomUUID(),
    sourceSowingId: first,
    occurredOn: "2026-06-01",
    stockUnit: "grams",
    amount: null,
  });
  await recordHarvest(store.db, auth, {
    requestId: randomUUID(),
    sourceSowingId: first,
    occurredOn: "2026-06-02",
    stockUnit: "grams",
    amount: "0.125",
  });
  const original = await recordObservation(store.db, auth, observe(first));
  await cancelSowing(store.db, auth, {
    requestId: randomUUID(),
    sowingId: first,
    returnedAmount: "0",
    reason: "Resowing",
  });
  const correction = await recordObservation(store.db, auth, {
    ...observe(first),
    correctsId: original.id,
    reason: "Counts corrected",
    value: { tested: 10, germinated: 9 },
  });
  const second = await sow(f.trialId, f.packet.id, " 001 ");
  await sow(f.trialId, f.packet.id, "=1+1");
  await draft(f.trialId, f.packet.id, "draft-only");
  const result = await prepareTrialCsv(store.db, auth, {
    requestId: randomUUID(),
    trialId: f.trialId,
  });
  const csv = rows(result.data);
  expect(csv.filter((r) => r.record_kind === "sowing")).toHaveLength(3);
  expect(
    csv.filter((r) => r.sowing_id === first).every((r) => r.sowing_state === "cancelled"),
  ).toBe(true);
  expect(csv.find((r) => r.sowing_id === second)).toMatchObject({
    plot_id: " 001 ",
    replicate: "01",
    sowing_state: "confirmed",
  });
  expect(csv.filter((r) => r.record_kind === "harvest").map((r) => r.harvest_amount)).toEqual([
    "",
    "0.125",
  ]);
  expect(csv.find((r) => r.observation_id === original.id)).toMatchObject({
    observation_state: "corrected",
    observation_numeric_value: "80.0000000000",
  });
  expect(csv.find((r) => r.observation_id === correction.id)).toMatchObject({
    observation_state: "current",
    corrects_observation_id: original.id,
    observation_numeric_value: "90.0000000000",
    observation_method: '\'=HYPERLINK("https://example.test")',
  });
  expect(csv.some((r) => r.plot_id === "'=1+1")).toBe(true);
  expect(Buffer.from(result.data, "base64").toString()).not.toMatch(
    /PRIVATE|actorId|organizationId|collectionId|actor_id|csv-private-actor|draft-only/,
  );
  const metadata = await previewMetadataSheet(store.db, auth, {
    trialId: f.trialId,
  });
  expect(metadata.rows.map((r) => r.plot_id)).toEqual(["=1+1"]);
  expect(metadata.excluded).toHaveLength(2);
});
it("stores only a minimal preparation receipt/audit, refuses stale replay and permits a fresh download", async () => {
  const f = await fixture();
  await sow(f.trialId, f.packet.id, "001");
  const requestId = randomUUID();
  await prepareTrialCsv(store.db, auth, { requestId, trialId: f.trialId });
  const [receipt] = await store.db
    .select()
    .from(s.seedCommands)
    .where(eq(s.seedCommands.requestId, requestId));
  expect(Object.keys(receipt.result)).toEqual(["exportId"]);
  await expect(prepareTrialCsv(store.db, auth, { requestId, trialId: f.trialId })).rejects.toThrow(
    "already prepared",
  );
  await expect(
    prepareTrialCsv(store.db, auth, { requestId, trialId: randomUUID() }),
  ).rejects.toThrow("different input");
  const prepared = await store.db
    .select()
    .from(s.seedEvents)
    .where(eq(s.seedEvents.kind, "trial_csv_prepared"));
  const event = prepared.find((e) => e.payload.trialId === f.trialId);
  expect(event?.payload).toMatchObject({ rowCount: 1, version: 1 });
  expect(JSON.stringify(receipt.result) + JSON.stringify(event?.payload)).not.toMatch(
    /plot_id|sown_amount|PRIVATE|data/,
  );
  expect(
    rows(
      (
        await prepareTrialCsv(store.db, auth, {
          requestId: randomUUID(),
          trialId: f.trialId,
        })
      ).data,
    ),
  ).toHaveLength(1);
});
it("rolls back preparation when the serializer fails, then retries the same UUID", async () => {
  const f = await fixture();
  await sow(f.trialId, f.packet.id, "001");
  const requestId = randomUUID();
  const brokenWriter = () => {
    throw new Error("Forced file failure");
  };
  await expect(
    prepareTrialCsv(store.db, auth, { requestId, trialId: f.trialId }, brokenWriter),
  ).rejects.toThrow();
  expect(
    await store.db.select().from(s.seedCommands).where(eq(s.seedCommands.requestId, requestId)),
  ).toHaveLength(0);
  expect(
    rows((await prepareTrialCsv(store.db, auth, { requestId, trialId: f.trialId })).data),
  ).toHaveLength(1);
});
it("fails closed for absent/foreign trials and a closed pilot", async () => {
  const f = await fixture();
  const [foreign] = await store.db
    .insert(s.seedCollections)
    .values({ organizationId: "foreign-csv", name: "Other" })
    .returning();
  const [trial] = await store.db
    .insert(s.seedTrials)
    .values({
      organizationId: "foreign-csv",
      collectionId: foreign.id,
      actorId,
      code: "T-FOREIGN",
      name: "Other",
      season: "2026",
      site: "Other",
    })
    .returning();
  for (const trialId of [randomUUID(), trial.id])
    await expect(
      prepareTrialCsv(store.db, auth, { requestId: randomUUID(), trialId }),
    ).rejects.toThrow("not found");
  enabled = false;
  try {
    await expect(
      prepareTrialCsv(store.db, auth, {
        requestId: randomUUID(),
        trialId: f.trialId,
      }),
    ).rejects.toThrow("unavailable");
  } finally {
    enabled = true;
  }
});
it("reads observation metadata in bounded chunks beyond 200 sowings", async () => {
  const f = await fixture();
  const drafts = [];
  for (let n = 0; n < 201; n++)
    drafts.push(await draft(f.trialId, f.packet.id, String(n).padStart(3, "0")));
  const sowings = [];
  for (let n = 0; n < drafts.length; n += 200)
    sowings.push(
      ...(
        await confirmSowings(store.db, auth, {
          requestId: randomUUID(),
          trialId: f.trialId,
          drafts: drafts.slice(n, n + 200).map((d) => ({ draftId: d.draftId, version: d.version })),
        })
      ).sowingIds,
    );
  const observed = await recordObservation(store.db, auth, observe(sowings[200]));
  const output = rows(
    (
      await prepareTrialCsv(store.db, auth, {
        requestId: randomUUID(),
        trialId: f.trialId,
      })
    ).data,
  );
  expect(output).toHaveLength(202);
  expect(output.find((r) => r.observation_id === observed.id)).toMatchObject({
    plot_id: "200",
    sowing_state: "confirmed",
    observation_state: "current",
  });
});
