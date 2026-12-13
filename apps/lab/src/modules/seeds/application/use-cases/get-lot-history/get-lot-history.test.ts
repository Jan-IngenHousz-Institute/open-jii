import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";

import * as s from "../../../../../db/schema.ts";
import { testDatabase } from "../../../../../testing/database.ts";
import { groupSeedHistory } from "../../../core/rules/history.ts";
import { seedAuthorization } from "../../services/seed-authorization.server.ts";
import { runSeedCommand } from "../../services/seed-command.server.ts";
import { applyStockMovements } from "../../services/seed-stock.server.ts";
import { seedWrite } from "../../services/seed-store.server.ts";
import { cancelSowing } from "../cancel-sowing/cancel-sowing.server.ts";
import { confirmSowings } from "../confirm-sowings/confirm-sowings.server.ts";
import { createTrial } from "../create-trial/create-trial.server.ts";
import { registerLot } from "../register-lot/register-lot.server.ts";
import { removeSowingDraft } from "../remove-sowing-draft/remove-sowing-draft.server.ts";
import { saveSowingDraft } from "../save-sowing-draft/save-sowing-draft.server.ts";
import { getLotHistory } from "./get-lot-history.server.ts";

let store: Awaited<ReturnType<typeof testDatabase>>,
  authorize: ReturnType<typeof seedAuthorization>,
  other: ReturnType<typeof seedAuthorization>;
let lot: Awaited<ReturnType<typeof registerLot>>;
const actor = { id: "history-member", accessStatus: "approved" };
const environment = {
  SEEDS_PILOT: JSON.stringify({
    organizationId: "1beb5413-3b39-4d16-81b9-87ea686dfb45",
    userIds: [actor.id],
  }),
};
const receiptId = randomUUID(),
  withdrawalId = randomUUID(),
  correctionId = randomUUID(),
  unknownId = randomUUID();
beforeAll(async () => {
  store = await testDatabase(4, true);
  await store.db.insert(s.user).values({
    id: actor.id,
    name: "History member",
    email: "private-history@example.invalid",
    accessStatus: "approved",
  });
  authorize = seedAuthorization(
    store.db,
    async () => actor,
    () => environment,
  );
  await store.db
    .insert(s.seedCollections)
    .values({ organizationId: "other-history-org", name: "Other" });
  other = seedAuthorization(
    store.db,
    async () => actor,
    () => ({
      SEEDS_PILOT: JSON.stringify({
        organizationId: "other-history-org",
        userIds: [actor.id],
      }),
    }),
  );
  lot = await registerLot(store.db, authorize, {
    requestId: randomUUID(),
    stockUnit: "grams",
  });
  const movement = async (id: string, kind: "receipt" | "withdrawal", amount: string) =>
    seedWrite(store.db, authorize, (tx, scope) =>
      runSeedCommand(
        tx,
        scope,
        { requestId: randomUUID(), kind: "history_test", payload: { id } },
        async (command) => ({
          result: { id },
          apply: async () => {
            await applyStockMovements(tx, scope, command, [
              {
                id,
                packetId: lot.packetId,
                unit: "grams",
                kind,
                amount,
                reason: "Reviewed history fixture",
              },
            ]);
          },
        }),
      ),
    );
  await movement(receiptId, "receipt", "3.5");
  await movement(withdrawalId, "withdrawal", "0.5");
  await seedWrite(store.db, authorize, async (tx, scope) => {
    await tx.insert(s.seedEvents).values({
      id: unknownId,
      organizationId: scope.organizationId,
      collectionId: scope.collectionId,
      actorId: actor.id,
      lotId: lot.id,
      packetId: lot.packetId,
      kind: "future_workflow_recorded",
      payload: {
        privateNote: "Do not return arbitrary JSON",
        email: "private-payload@example.invalid",
      },
    });
    return runSeedCommand(
      tx,
      scope,
      { requestId: randomUUID(), kind: "history_correction", payload: {} },
      async (command) => ({
        result: { id: correctionId },
        apply: async () => {
          await applyStockMovements(tx, scope, command, [
            {
              id: correctionId,
              packetId: lot.packetId,
              unit: "grams",
              kind: "correction",
              correctsMovementId: withdrawalId,
              correction: "delta",
              amount: "0.1",
              reason: "Original withdrawal was overstated",
            },
          ]);
        },
      }),
    );
  });
});
afterAll(async () => {
  await store?.dispose();
});
it("reads every lot event in recorded order with explicit safe actor, links and exact stock facts", async () => {
  const history = await getLotHistory(store.db, authorize, lot.id);
  expect(history.events.map((e) => e.id)).toEqual([
    expect.any(String),
    receiptId,
    withdrawalId,
    unknownId,
    correctionId,
  ]);
  const withdrawal = history.events.find((e) => e.id === withdrawalId);
  expect(withdrawal).toMatchObject({
    actorName: "History member",
    title: "Stock withdrawn",
    category: "stock",
    stock: { delta: "-0.5", before: "3.5", after: "3", unit: "grams" },
    packet: { id: lot.packetId, code: lot.packetCode },
  });
  expect(history.events.find((e) => e.id === unknownId)?.title).toBe("Recorded seed event");
  const text = JSON.stringify(history);
  for (const secret of [
    actor.id,
    "private-history@example.invalid",
    "private-payload@example.invalid",
    "Do not return arbitrary JSON",
    "organizationId",
    "collectionId",
    "commandId",
  ])
    expect(text).not.toContain(secret);
});
it("keeps corrections beside the original without deleting or duplicating events, including filtered context", async () => {
  const history = await getLotHistory(store.db, authorize, lot.id);
  const all = groupSeedHistory(history.events, "all");
  const original = all.find((group) => group.event.id === withdrawalId);
  expect(original?.corrections.map((e) => e.id)).toEqual([correctionId]);
  expect(all.flatMap((group) => [group.event, ...group.corrections])).toHaveLength(
    history.events.length,
  );
  const stock = groupSeedHistory(history.events, "stock");
  expect(stock.map((group) => group.event.id)).toEqual([receiptId, withdrawalId]);
  expect(stock[1].corrections[0].reason).toBe("Original withdrawal was overstated");
  expect(groupSeedHistory(history.events, "moves")).toEqual([]);
});
it("fails absent and wrong-owner lots identically and reevaluates admission on every history read", async () => {
  await expect(getLotHistory(store.db, other, lot.id)).rejects.toThrow("Seed record was not found");
  await expect(getLotHistory(store.db, other, randomUUID())).rejects.toThrow(
    "Seed record was not found",
  );
  const saved = environment.SEEDS_PILOT;
  environment.SEEDS_PILOT = "";
  try {
    await expect(getLotHistory(store.db, authorize, lot.id)).rejects.toThrow(
      "Seeds are unavailable",
    );
  } finally {
    environment.SEEDS_PILOT = saved;
  }
});

it("shows scoped move endpoints and never resolves a foreign place from a payload", async () => {
  const scope = await authorize.read(),
    foreign = await other.read();
  const [place] = await store.db
    .insert(s.seedPlaces)
    .values({
      organizationId: scope.organizationId,
      collectionId: scope.collectionId,
      actorId: scope.actorId,
      name: "Seed cabinet",
      kind: "cabinet",
    })
    .returning();
  const [secret] = await store.db
    .insert(s.seedPlaces)
    .values({
      organizationId: foreign.organizationId,
      collectionId: foreign.collectionId,
      actorId: foreign.actorId,
      name: "Wrong-owner room secret",
      kind: "room",
    })
    .returning();
  const id = randomUUID();
  await store.db.insert(s.seedEvents).values({
    id,
    organizationId: scope.organizationId,
    collectionId: scope.collectionId,
    actorId: scope.actorId,
    lotId: lot.id,
    packetId: lot.packetId,
    kind: "packet_moved",
    reason: "Move fixture",
    payload: {
      fromPlaceId: secret.id,
      toPlaceId: place.id,
      commandId: randomUUID(),
    },
  });
  const history = await getLotHistory(store.db, authorize, lot.id);
  expect(history.events.find((e) => e.id === id)).toMatchObject({
    category: "moves",
    move: { from: "Place unavailable", to: "Seed cabinet" },
  });
  expect(JSON.stringify(history)).not.toContain("Wrong-owner room secret");
  expect(groupSeedHistory(history.events, "moves")).toHaveLength(1);
});

it("keeps correction chains and context when only a correction matches the filter", async () => {
  const history = await getLotHistory(store.db, authorize, lot.id);
  const original = history.events.find((e) => e.id === withdrawalId);
  const correction = history.events.find((e) => e.id === correctionId);
  if (!original || !correction) throw new Error("Missing history fixture");
  const next = {
    ...correction,
    id: randomUUID(),
    sequence: correction.sequence + 1,
    correctsId: correction.id,
    category: "observations" as const,
  };
  const groups = groupSeedHistory([next, correction, original], "observations");
  expect(groups).toHaveLength(1);
  expect(groups[0].event.id).toBe(original.id);
  expect(groups[0].corrections.map((e) => e.id)).toEqual([correction.id, next.id]);
  const orphan = { ...next, id: randomUUID(), correctsId: randomUUID() };
  expect(groupSeedHistory([orphan], "all")[0].event.id).toBe(orphan.id);
});

it("projects trial and plot links for saved, confirmed, cancelled and removed sowings", async () => {
  const ownLot = await registerLot(store.db, authorize, {
    requestId: randomUUID(),
    stockUnit: "grams",
  });
  await seedWrite(store.db, authorize, (tx, scope) =>
    runSeedCommand(
      tx,
      scope,
      { requestId: randomUUID(), kind: "history_receipt", payload: {} },
      async (command) => ({
        result: {},
        apply: async () => {
          await applyStockMovements(tx, scope, command, [
            {
              id: randomUUID(),
              packetId: ownLot.packetId,
              unit: "grams",
              kind: "receipt",
              amount: "5",
              reason: "History fixture",
            },
          ]);
        },
      }),
    ),
  );
  const { trialId } = await createTrial(store.db, authorize, {
    requestId: randomUUID(),
    name: "History trial",
    season: "2026",
    site: "Test",
    experimentReference: null,
  });
  const input = {
    trialId,
    draftId: null,
    version: null,
    identifier: "Plot A",
    replicate: "R1",
    packetId: ownLot.packetId,
    unit: "grams",
    amount: "1",
    sownOn: "2026-11-20",
  };
  const draft = await saveSowingDraft(store.db, authorize, {
    ...input,
    requestId: randomUUID(),
  });
  const confirmed = await confirmSowings(store.db, authorize, {
    requestId: randomUUID(),
    trialId,
    drafts: [{ draftId: draft.draftId, version: draft.version }],
  });
  await cancelSowing(store.db, authorize, {
    requestId: randomUUID(),
    sowingId: confirmed.sowingIds[0],
    returnedAmount: "0",
    reason: "Cancelled fixture",
  });
  const next = await saveSowingDraft(store.db, authorize, {
    ...input,
    requestId: randomUUID(),
  });
  await removeSowingDraft(store.db, authorize, {
    requestId: randomUUID(),
    trialId,
    draftId: next.draftId,
    version: next.version,
  });
  const history = await getLotHistory(store.db, authorize, ownLot.id);
  const sowings = history.events.filter((event) => event.title.startsWith("Sowing"));
  expect(sowings.map((event) => event.title)).toEqual([
    "Sowing draft saved",
    "Sowing confirmed",
    "Sowing cancelled",
    "Sowing draft saved",
    "Sowing draft removed",
  ]);
  for (const event of sowings) {
    expect(event.trial).toEqual({
      id: trialId,
      code: expect.stringMatching(/^T/),
      plot: "Plot A",
      replicate: "R1",
    });
    expect(event.packet).toEqual({
      id: ownLot.packetId,
      code: ownLot.packetCode,
    });
  }
  expect(history.events.find((event) => event.title === "Lot registered")?.trial).toBeNull();
});

it("does not project foreign trials, foreign plots or plots from another trial", async () => {
  const own = await authorize.read(),
    foreign = await other.read();
  const trials = [];
  for (const [scope, code] of [
    [own, "History-own"],
    [foreign, "History-secret"],
  ] as const) {
    const [trial] = await store.db
      .insert(s.seedTrials)
      .values({
        organizationId: scope.organizationId,
        collectionId: scope.collectionId,
        actorId: actor.id,
        code,
        name: code,
        site: "Test",
        season: "2026",
      })
      .returning();
    const [plot] = await store.db
      .insert(s.seedPlots)
      .values({
        organizationId: scope.organizationId,
        collectionId: scope.collectionId,
        actorId: actor.id,
        trialId: trial.id,
        identifier: `${code}-plot`,
        replicate: "",
      })
      .returning();
    trials.push({ trial, plot });
  }
  for (const payload of [
    { trialId: trials[1].trial.id, plotId: trials[1].plot.id },
    { trialId: trials[0].trial.id, plotId: trials[1].plot.id },
    { trialId: trials[0].trial.id, plotId: randomUUID() },
    { trialId: "malformed", plotId: "malformed" },
  ]) {
    const id = randomUUID();
    await store.db.insert(s.seedEvents).values({
      id,
      organizationId: own.organizationId,
      collectionId: own.collectionId,
      actorId: actor.id,
      lotId: lot.id,
      packetId: lot.packetId,
      kind: "sowing_cancelled",
      payload,
    });
    const history = await getLotHistory(store.db, authorize, lot.id);
    expect(history.events.find((event) => event.id === id)?.trial).toBeNull();
    expect(JSON.stringify(history)).not.toContain("History-secret");
  }
});
