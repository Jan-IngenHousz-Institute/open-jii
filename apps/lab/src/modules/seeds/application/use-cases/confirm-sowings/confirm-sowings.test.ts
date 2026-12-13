import { eq } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";

import * as s from "../../../../../db/schema.ts";
import { testDatabase } from "../../../../../testing/database.ts";
import {
  JII_SEED_ORGANIZATION,
  seedAuthorization,
} from "../../services/seed-authorization.server.ts";
import type { SeedAuthorization } from "../../services/seed-authorization.server.ts";
import { cancelSowing } from "../cancel-sowing/cancel-sowing.server.ts";
import { createTrial } from "../create-trial/create-trial.server.ts";
import { getTrialDetails } from "../get-trial-details/get-trial-details.server.ts";
import { listLotTrials } from "../list-lot-trials/list-lot-trials.server.ts";
import { listTrials } from "../list-trials/list-trials.server.ts";
import { removeSowingDraft } from "../remove-sowing-draft/remove-sowing-draft.server.ts";
import { saveSowingDraft } from "../save-sowing-draft/save-sowing-draft.server.ts";
import { updateTrial } from "../update-trial/update-trial.server.ts";
import { confirmSowings } from "./confirm-sowings.server.ts";

let store: Awaited<ReturnType<typeof testDatabase>>;
let apiAuthorization: SeedAuthorization;
let otherAuthorization: SeedAuthorization;
const principal = { id: "trial-pilot", accessStatus: "approved" };
let packetCode = 0;
let environment = {
  SEEDS_PILOT: JSON.stringify({
    organizationId: JII_SEED_ORGANIZATION,
    userIds: [principal.id],
  }),
};
const fields = {
  name: "Germination trial",
  season: "Spring 2027",
  site: "Greenhouse",
  experimentReference: "experiment-opaque-reference",
};
beforeAll(async () => {
  store = await testDatabase(4, true);
  await store.db.insert(s.user).values(
    [principal, { id: "other-trial-pilot", accessStatus: "approved" }].map((p) => ({
      ...p,
      name: "Pilot",
      email: `${p.id}@example.test`,
    })),
  );
  await store.db.insert(s.seedCollections).values({ organizationId: "other-org", name: "Other" });
  apiAuthorization = seedAuthorization(
    store.db,
    async () => principal,
    () => environment,
  );
  otherAuthorization = seedAuthorization(
    store.db,
    async () => ({ id: "other-trial-pilot", accessStatus: "approved" }),
    () => ({
      SEEDS_PILOT: JSON.stringify({
        organizationId: "other-org",
        userIds: ["other-trial-pilot"],
      }),
    }),
  );
});
afterAll(async () => {
  await store?.dispose();
});
async function newTrial() {
  return (
    await createTrial(store.db, apiAuthorization, {
      requestId: randomUUID(),
      ...fields,
    })
  ).trialId;
}
async function newPacket(balance: string | null = "100", stockUnit = "seeds", alternate = false) {
  const [collection] = await store.db
    .select()
    .from(s.seedCollections)
    .where(eq(s.seedCollections.organizationId, alternate ? "other-org" : JII_SEED_ORGANIZATION));
  const scope = {
    organizationId: collection.organizationId,
    collectionId: collection.id,
    actorId: alternate ? "other-trial-pilot" : principal.id,
  };
  const code = String(++packetCode);
  const [lot] = await store.db
    .insert(s.seedLots)
    .values({ ...scope, code: `L-${code}` })
    .returning();
  const [packet] = await store.db
    .insert(s.seedPackets)
    .values({
      ...scope,
      code: `P-${code}`,
      labelCode: `S${code.padStart(8, "0")}`,
      lotId: lot.id,
      stockUnit,
      balance,
    })
    .returning();
  return packet;
}
async function draft(
  trialId: string,
  packet: typeof s.seedPackets.$inferSelect,
  identifier: string,
  amount = "10",
) {
  return saveSowingDraft(store.db, apiAuthorization, {
    requestId: randomUUID(),
    trialId,
    draftId: null,
    version: null,
    identifier,
    replicate: "01",
    packetId: packet.id,
    unit: packet.stockUnit,
    amount,
    sownOn: "2027-03-01",
  });
}
async function balance(id: string) {
  return (await store.db.select().from(s.seedPackets).where(eq(s.seedPackets.id, id)))[0].balance;
}
async function receiptCount(requestId: string) {
  return (
    await store.db.select().from(s.seedCommands).where(eq(s.seedCommands.requestId, requestId))
  ).length;
}
it("creates permanent sequential trial codes once, updates descriptive details, and preserves opaque experiment references", async () => {
  const input = { requestId: randomUUID(), ...fields };
  const first = await createTrial(store.db, apiAuthorization, input);
  expect(await createTrial(store.db, apiAuthorization, input)).toEqual(first);
  expect(await getTrialDetails(store.db, apiAuthorization, first.trialId)).toMatchObject({
    ...fields,
    code: "T-000001",
  });
  await updateTrial(store.db, apiAuthorization, {
    requestId: randomUUID(),
    trialId: first.trialId,
    ...fields,
    name: "Renamed",
  });
  expect(await getTrialDetails(store.db, apiAuthorization, first.trialId)).toMatchObject({
    name: "Renamed",
    code: "T-000001",
    experimentReference: fields.experimentReference,
  });
  const next = await createTrial(store.db, apiAuthorization, {
    requestId: randomUUID(),
    ...fields,
    experimentReference: null,
  });
  expect((await getTrialDetails(store.db, apiAuthorization, next.trialId)).code).toBe("T-000002");
});
it("keeps literal plot identifiers/replicates and editable versioned drafts without changing stock", async () => {
  const trialId = await newTrial();
  const packet = await newPacket();
  const first = await draft(trialId, packet, " 001 ");
  const detail = await getTrialDetails(store.db, apiAuthorization, trialId);
  expect(detail.plots[0]).toMatchObject({
    identifier: " 001 ",
    replicate: "01",
  });
  const changed = await saveSowingDraft(store.db, apiAuthorization, {
    requestId: randomUUID(),
    trialId,
    draftId: first.draftId,
    version: first.version,
    identifier: " 001 ",
    replicate: "01",
    packetId: packet.id,
    unit: "seeds",
    amount: "12",
    sownOn: "2027-03-02",
  });
  expect(changed.version).not.toBe(first.version);
  expect(await balance(packet.id)).toBe("100.000");
  await expect(
    confirmSowings(store.db, apiAuthorization, {
      requestId: randomUUID(),
      trialId,
      drafts: [{ draftId: first.draftId, version: first.version }],
    }),
  ).rejects.toThrow("draft changed");
  await draft(trialId, packet, "001");
  expect((await getTrialDetails(store.db, apiAuthorization, trialId)).plots).toHaveLength(2);
  await removeSowingDraft(store.db, apiAuthorization, {
    requestId: randomUUID(),
    trialId,
    draftId: changed.draftId,
    version: changed.version,
  });
  const [removed] =
    await store.client`select lot_id,packet_id,payload from seed_events where kind='sowing_draft_removed' and payload->>'draftId'=${changed.draftId}`;
  expect(removed).toMatchObject({
    lot_id: packet.lotId,
    packet_id: packet.id,
    payload: { trialId, plotId: first.plotId, draftId: changed.draftId },
  });
  expect(await balance(packet.id)).toBe("100.000");
});
it("safely edits a draft to a packet with a different unit", async () => {
  const trialId = await newTrial();
  const seeds = await newPacket();
  const grams = await newPacket("1.5", "grams");
  const first = await draft(trialId, seeds, "unit-change");
  await saveSowingDraft(store.db, apiAuthorization, {
    requestId: randomUUID(),
    trialId,
    draftId: first.draftId,
    version: first.version,
    identifier: "unit-change",
    replicate: "01",
    packetId: grams.id,
    unit: "grams",
    amount: "0.125",
    sownOn: "2027-03-01",
  });
  expect((await getTrialDetails(store.db, apiAuthorization, trialId)).drafts[0]).toMatchObject({
    packetId: grams.id,
    stockUnit: "grams",
    amount: "0.125",
  });
  expect(await balance(seeds.id)).toBe("100.000");
  expect(await balance(grams.id)).toBe("1.500");
});
it("confirms multiple lots atomically, keeps one receipt, and replays after drafts were consumed", async () => {
  const trialId = await newTrial();
  const a = await newPacket();
  const b = await newPacket("1", "grams");
  const first = await draft(trialId, a, "001", "20");
  const second = await draft(trialId, b, "002", "0.125");
  const input = {
    requestId: randomUUID(),
    trialId,
    drafts: [
      { draftId: first.draftId, version: first.version },
      { draftId: second.draftId, version: second.version },
    ],
  };
  const result = await confirmSowings(store.db, apiAuthorization, input);
  expect(
    await confirmSowings(store.db, apiAuthorization, {
      ...input,
      drafts: [...input.drafts].reverse(),
    }),
  ).toEqual(result);
  expect(await balance(a.id)).toBe("80.000");
  expect(await balance(b.id)).toBe("0.875");
  expect((await getTrialDetails(store.db, apiAuthorization, trialId)).drafts).toHaveLength(0);
  expect((await getTrialDetails(store.db, apiAuthorization, trialId)).sowings).toHaveLength(2);
  expect(await receiptCount(input.requestId)).toBe(1);
  const movements =
    await store.client`select command_id from seed_stock_movements where id in (${result.movementIds[0]},${result.movementIds[1]})`;
  const [receipt] = await store.db
    .select()
    .from(s.seedCommands)
    .where(eq(s.seedCommands.requestId, input.requestId));
  expect(movements).toHaveLength(2);
  expect(movements.every((m) => m.command_id === receipt.id)).toBe(true);
  expect(await listLotTrials(store.db, apiAuthorization, a.lotId)).toMatchObject([
    { trialId, plot: "001", replicate: "01", cancelled: null },
  ]);
});
it.each([null, "0"])(
  "refuses confirmation from unknown/empty stock (%s) without any partial effects",
  async (amount) => {
    const trialId = await newTrial();
    const a = await newPacket();
    const b = await newPacket(amount);
    const first = await draft(trialId, a, "good");
    const second = await draft(trialId, b, "bad");
    const input = {
      requestId: randomUUID(),
      trialId,
      drafts: [
        { draftId: first.draftId, version: first.version },
        { draftId: second.draftId, version: second.version },
      ],
    };
    await expect(confirmSowings(store.db, apiAuthorization, input)).rejects.toThrow();
    expect(await balance(a.id)).toBe("100.000");
    expect((await getTrialDetails(store.db, apiAuthorization, trialId)).sowings).toHaveLength(0);
    expect((await getTrialDetails(store.db, apiAuthorization, trialId)).drafts).toHaveLength(2);
    expect(await receiptCount(input.requestId)).toBe(0);
  },
);
it("checks cumulative withdrawals when several plots use one packet", async () => {
  const trialId = await newTrial();
  const p = await newPacket("15");
  const a = await draft(trialId, p, "a");
  const b = await draft(trialId, p, "b");
  const refs = [a, b].map((d) => ({ draftId: d.draftId, version: d.version }));
  await expect(
    confirmSowings(store.db, apiAuthorization, {
      requestId: randomUUID(),
      trialId,
      drafts: refs,
    }),
  ).rejects.toThrow();
  expect(await balance(p.id)).toBe("15.000");
});
it("rolls stock, immutable receipt and facts back when writing a sowing fails after stock effects", async () => {
  const trialId = await newTrial();
  const p = await newPacket();
  const d = await draft(trialId, p, "rollback");
  await store.inspect.unsafe(
    "create function fail_trial_fixture() returns trigger language plpgsql as $$ begin raise exception 'confidential fixture text'; end; $$",
  );
  await store.inspect.unsafe(
    "create trigger fail_trial_fixture before insert on seed_sowings for each row execute function fail_trial_fixture()",
  );
  const input = {
    requestId: randomUUID(),
    trialId,
    drafts: [{ draftId: d.draftId, version: d.version }],
  };
  try {
    await expect(confirmSowings(store.db, apiAuthorization, input)).rejects.toThrow(
      "Seed operation failed. Please retry.",
    );
  } finally {
    await store.inspect.unsafe("drop trigger fail_trial_fixture on seed_sowings");
    await store.inspect.unsafe("drop function fail_trial_fixture()");
  }
  expect(await balance(p.id)).toBe("100.000");
  expect(await receiptCount(input.requestId)).toBe(0);
  expect((await getTrialDetails(store.db, apiAuthorization, trialId)).drafts).toHaveLength(1);
  await confirmSowings(store.db, apiAuthorization, input);
  expect(await balance(p.id)).toBe("90.000");
});
it("confirms concurrent retries once and rejects a changed payload under the same request UUID", async () => {
  const trialId = await newTrial();
  const p = await newPacket();
  const d = await draft(trialId, p, "concurrent");
  const input = {
    requestId: randomUUID(),
    trialId,
    drafts: [{ draftId: d.draftId, version: d.version }],
  };
  const [a, b] = await Promise.all([
    confirmSowings(store.db, apiAuthorization, input),
    confirmSowings(store.db, apiAuthorization, input),
  ]);
  expect(a).toEqual(b);
  expect(await balance(p.id)).toBe("90.000");
  await expect(
    confirmSowings(store.db, apiAuthorization, {
      ...input,
      trialId: randomUUID(),
    }),
  ).rejects.toThrow();
  await expect(
    createTrial(store.db, apiAuthorization, {
      requestId: input.requestId,
      ...fields,
    }),
  ).rejects.toThrow();
});
it("requires cancellation before another effective sowing, returns only the actual partial amount, and permits a new draft", async () => {
  const trialId = await newTrial();
  const p = await newPacket();
  const d = await draft(trialId, p, "resow");
  const confirmed = await confirmSowings(store.db, apiAuthorization, {
    requestId: randomUUID(),
    trialId,
    drafts: [{ draftId: d.draftId, version: d.version }],
  });
  await expect(draft(trialId, p, "resow")).rejects.toThrow("Cancel the existing sowing");
  const cancel = {
    requestId: randomUUID(),
    sowingId: confirmed.sowingIds[0],
    returnedAmount: "4",
    reason: "Plot withdrawn",
  };
  const a = await cancelSowing(store.db, apiAuthorization, cancel);
  expect(await cancelSowing(store.db, apiAuthorization, cancel)).toEqual(a);
  expect(await balance(p.id)).toBe("94.000");
  const [cancelEvent] =
    await store.client`select payload from seed_events where kind='sowing_cancelled' and payload->>'sowingId'=${confirmed.sowingIds[0]}`;
  expect(cancelEvent.payload).toMatchObject({
    trialId,
    plotId: d.plotId,
    sowingId: confirmed.sowingIds[0],
    cancellationId: a.cancellationId,
    returnedAmount: "4",
  });
  await expect(
    cancelSowing(store.db, apiAuthorization, {
      ...cancel,
      requestId: randomUUID(),
    }),
  ).rejects.toThrow("already cancelled");
  const resow = await draft(trialId, p, "resow", "5");
  await confirmSowings(store.db, apiAuthorization, {
    requestId: randomUUID(),
    trialId,
    drafts: [{ draftId: resow.draftId, version: resow.version }],
  });
  expect(await balance(p.id)).toBe("89.000");
  const detail = await getTrialDetails(store.db, apiAuthorization, trialId);
  expect(detail.plots).toHaveLength(1);
  expect(detail.sowings).toHaveLength(2);
  expect(detail.sowings.filter((r) => r.cancellation)).toHaveLength(1);
  expect(
    (await listLotTrials(store.db, apiAuthorization, p.lotId)).filter((r) => r.cancelled),
  ).toHaveLength(1);
});
it("allows zero returned seed with no credit movement, and rejects overreturns/fractional seeds", async () => {
  const trialId = await newTrial();
  const p = await newPacket();
  const d = await draft(trialId, p, "no-return");
  const result = await confirmSowings(store.db, apiAuthorization, {
    requestId: randomUUID(),
    trialId,
    drafts: [{ draftId: d.draftId, version: d.version }],
  });
  for (const returnedAmount of ["11", "0.5", "-1", "1e1"])
    await expect(
      cancelSowing(store.db, apiAuthorization, {
        requestId: randomUUID(),
        sowingId: result.sowingIds[0],
        returnedAmount,
        reason: "Cancelled",
      }),
    ).rejects.toThrow();
  const cancelled = await cancelSowing(store.db, apiAuthorization, {
    requestId: randomUUID(),
    sowingId: result.sowingIds[0],
    returnedAmount: "0",
    reason: "No seed returned",
  });
  expect(cancelled.movementId).toBeNull();
  expect(await balance(p.id)).toBe("90.000");
});
it("rejects invalid amounts before PostgreSQL can round them", async () => {
  const trialId = await newTrial();
  const grams = await newPacket("2", "grams");
  const seeds = await newPacket();
  for (const amount of ["0", "-1", "0.0001", "1e3", "100000000000000000"])
    await expect(draft(trialId, grams, "invalid", amount)).rejects.toThrow();
  await expect(draft(trialId, seeds, "fraction", "1.1")).rejects.toThrow();
  expect((await getTrialDetails(store.db, apiAuthorization, trialId)).drafts).toHaveLength(0);
});
it("scopes every lookup, batch reference and lot history without exposing another collection", async () => {
  const privateTrial = await createTrial(store.db, otherAuthorization, {
    requestId: randomUUID(),
    ...fields,
    name: "Private trial",
  });
  const p = await newPacket("10", "seeds", true);
  await expect(getTrialDetails(store.db, apiAuthorization, privateTrial.trialId)).rejects.toThrow(
    "Seed record was not found",
  );
  await expect(getTrialDetails(store.db, apiAuthorization, randomUUID())).rejects.toThrow(
    "Seed record was not found",
  );
  await expect(listLotTrials(store.db, apiAuthorization, p.lotId)).rejects.toThrow(
    "Seed record was not found",
  );
  expect(
    (await listTrials(store.db, apiAuthorization)).some((t) => t.id === privateTrial.trialId),
  ).toBe(false);
  await expect(draft(await newTrial(), p, "foreign")).rejects.toThrow("Seed record was not found");
});
it("rechecks the pilot gate for writes and closes all reads when the grant disappears", async () => {
  const saved = environment;
  environment = { SEEDS_PILOT: "" };
  try {
    await expect(listTrials(store.db, apiAuthorization)).rejects.toThrow("Seeds are unavailable");
    await expect(
      createTrial(store.db, apiAuthorization, {
        requestId: randomUUID(),
        ...fields,
      }),
    ).rejects.toThrow("Seeds are unavailable");
  } finally {
    environment = saved;
  }
});
