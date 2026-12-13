import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";

import { domainTransaction } from "../../../../../common/transaction.server.ts";
import * as s from "../../../../../db/schema.ts";
import { testDatabase } from "../../../../../testing/database.ts";
import {
  personalSeedActions,
  redactSeedActors,
} from "../../../../privacy/infrastructure/repositories/seeds-privacy.repository.server.ts";
import {
  JII_SEED_ORGANIZATION,
  seedAuthorization,
} from "../../services/seed-authorization.server.ts";
import { getCrossGenotypeOptions } from "../get-cross-genotype-options/get-cross-genotype-options.server.ts";
import { getGenotypeDetails } from "../get-genotype-details/get-genotype-details.server.ts";
import { getLotDetails } from "../get-lot-details/get-lot-details.server.ts";
import { getLotHistory } from "../get-lot-history/get-lot-history.server.ts";
import { getRegistrationOverview } from "../get-registration-overview/get-registration-overview.server.ts";
import { recordCross } from "../record-cross/record-cross.server.ts";
import { registerGenotype } from "../register-genotype/register-genotype.server.ts";
import { registerLot } from "../register-lot/register-lot.server.ts";
import { assignCrossGenotype } from "./assign-cross-genotype.server.ts";

let store: Awaited<ReturnType<typeof testDatabase>>;
let authorize: ReturnType<typeof seedAuthorization>;
const actor = { id: "genotype-breeder", accessStatus: "approved" };
const secondActor = { id: "genotype-breeder-2", accessStatus: "approved" };
let environment = {
  SEEDS_PILOT: JSON.stringify({
    organizationId: JII_SEED_ORGANIZATION,
    userIds: [actor.id, secondActor.id],
  }),
};
beforeAll(async () => {
  store = await testDatabase(4, true);
  await store.db.insert(s.user).values(
    [actor, secondActor].map((a) => ({
      ...a,
      name: "Demo breeder",
      email: `${a.id}@example.invalid`,
    })),
  );
  authorize = seedAuthorization(
    store.db,
    async () => actor,
    () => environment,
  );
});
afterAll(async () => {
  await store?.dispose();
});
const crossInput = () => ({
  requestId: randomUUID(),
  maternalLotId: null,
  paternalLotId: null,
  occurredOn: "2026-11-13",
  stockUnit: "seeds",
  amount: null,
});
async function cross() {
  return recordCross(store.db, authorize, crossInput());
}
async function genotype(name = "Assigned line") {
  return registerGenotype(store.db, authorize, {
    requestId: randomUUID(),
    name,
  });
}
const input = (lotId: string, genotypeId: string) => ({
  requestId: randomUUID(),
  lotId,
  selection: { kind: "existing", genotypeId },
});
async function lot(id: string) {
  return (await store.db.select().from(s.seedLots).where(eq(s.seedLots.id, id)))[0];
}
function assertPublic(value: unknown) {
  if (!value || typeof value !== "object") return;
  for (const [key, child] of Object.entries(value)) {
    expect(["actorId", "organizationId", "collectionId"]).not.toContain(key);
    assertPublic(child);
  }
}
it("assigns an existing genotype once with an append-only fact, one receipt/event and public history", async () => {
  const child = await cross(),
    g = await genotype();
  const root = await lot(child.lotId),
    before = await store.db.select().from(s.seedPackets);
  expect(await getCrossGenotypeOptions(store.db, authorize, child.lotId)).toMatchObject({
    canAssignGenotype: true,
    genotypes: expect.arrayContaining([expect.objectContaining({ id: g.id })]),
  });
  expect(await getLotDetails(store.db, authorize, root.code)).toMatchObject({
    canAssignGenotype: true,
  });
  const data = input(child.lotId, g.id),
    result = await assignCrossGenotype(store.db, authorize, data);
  expect(await assignCrossGenotype(store.db, authorize, data)).toEqual(result);
  expect(await lot(child.lotId)).toMatchObject({ genotypeId: g.id });
  expect(await getLotDetails(store.db, authorize, root.code)).toMatchObject({
    canAssignGenotype: false,
    genotype: { id: g.id },
  });
  expect((await getGenotypeDetails(store.db, authorize, g.code)).lots.map((l) => l.id)).toContain(
    child.lotId,
  );
  expect(
    (await getRegistrationOverview(store.db, authorize)).lots.find((l) => l.id === child.lotId)
      ?.genotypeId,
  ).toBe(g.id);
  const [fact] = await store.db
    .select()
    .from(s.seedLotGenotypeAssignments)
    .where(eq(s.seedLotGenotypeAssignments.id, result.assignmentId));
  expect(fact).toMatchObject({
    lotId: child.lotId,
    genotypeId: g.id,
    crossId: child.harvestId,
    createdGenotype: false,
    actorId: actor.id,
  });
  const events = (await getLotHistory(store.db, authorize, child.lotId)).events;
  const assignment = events.find((e) => e.id === result.assignmentId);
  expect(assignment).toMatchObject({
    title: "Genotype assigned",
    actorName: "Demo breeder",
    genotypeAssignment: {
      id: g.id,
      code: g.code,
      name: "Assigned line",
      createdGenotype: false,
    },
  });
  expect(assignment?.createdAt).toBeInstanceOf(Date);
  expect(
    await store.db
      .select()
      .from(s.seedCommands)
      .where(eq(s.seedCommands.requestId, data.requestId)),
  ).toHaveLength(1);
  expect(
    await store.db
      .select()
      .from(s.seedEvents)
      .where(eq(s.seedEvents.kind, "lot_genotype_assigned")),
  ).toHaveLength(1);
  expect(await store.db.select().from(s.seedPackets)).toEqual(before);
  assertPublic({
    result,
    options: await getCrossGenotypeOptions(store.db, authorize, child.lotId),
    events,
    detail: await getLotDetails(store.db, authorize, root.code),
  });
});
it("registers and assigns inline using normal genotype validation with one canonical receipt/event", async () => {
  const child = await cross();
  const before = (await store.db.select().from(s.seedCommands)).length;
  const data = {
    requestId: randomUUID(),
    lotId: child.lotId,
    selection: {
      kind: "new",
      genotype: {
        name: "  New offspring  ",
        aliases: [" Alias A "],
        sourceReference: "Accession 001",
      },
    },
  };
  const result = await assignCrossGenotype(store.db, authorize, data);
  expect(await assignCrossGenotype(store.db, authorize, data)).toEqual(result);
  const [g] = await store.db
    .select()
    .from(s.seedGenotypes)
    .where(eq(s.seedGenotypes.id, result.genotypeId));
  expect(g).toMatchObject({
    name: "New offspring",
    aliases: ["Alias A"],
    sourceReference: "Accession 001",
    actorId: actor.id,
  });
  expect(g.code).toMatch(/^G-\d{6}$/);
  expect((await store.db.select().from(s.seedCommands)).length).toBe(before + 1);
  const events = await store.db
    .select()
    .from(s.seedEvents)
    .where(eq(s.seedEvents.lotId, child.lotId));
  expect(events.filter((e) => e.kind === "lot_genotype_assigned")).toHaveLength(1);
  expect(events.find((e) => e.kind === "lot_genotype_assigned")?.payload).toMatchObject({
    assignmentId: result.assignmentId,
    genotypeId: g.id,
    createdGenotype: true,
  });
  expect(events.filter((e) => e.kind === "genotype_created")).toHaveLength(0);
  for (const invalid of [
    { name: "" },
    { name: "x", aliases: [""] },
    { name: "x", aliases: Array(31).fill("a") },
    { name: "x", sourceReference: "x".repeat(2001) },
  ]) {
    await expect(
      registerGenotype(store.db, authorize, {
        requestId: randomUUID(),
        ...invalid,
      }),
    ).rejects.toThrow();
    const fresh = await cross();
    await expect(
      assignCrossGenotype(store.db, authorize, {
        requestId: randomUUID(),
        lotId: fresh.lotId,
        selection: { kind: "new", genotype: invalid },
      }),
    ).rejects.toThrow();
    expect((await lot(fresh.lotId)).genotypeId).toBeNull();
  }
});
it("serializes duplicate retries and refuses any second assignment, changed input or another actor's receipt", async () => {
  const child = await cross(),
    first = await genotype("First"),
    second = await genotype("Second");
  const data = input(child.lotId, first.id);
  const results = await Promise.all([
    assignCrossGenotype(store.db, authorize, data),
    assignCrossGenotype(store.db, authorize, data),
  ]);
  expect(results[0]).toEqual(results[1]);
  await expect(
    assignCrossGenotype(store.db, authorize, {
      ...data,
      selection: { kind: "existing", genotypeId: second.id },
    }),
  ).rejects.toThrow("different input");
  for (const id of [first.id, second.id])
    await expect(assignCrossGenotype(store.db, authorize, input(child.lotId, id))).rejects.toThrow(
      "unassigned cross offspring",
    );
  await expect(
    assignCrossGenotype(
      store.db,
      seedAuthorization(
        store.db,
        async () => secondActor,
        () => environment,
      ),
      data,
    ),
  ).rejects.toThrow("different input");
  expect((await lot(child.lotId)).genotypeId).toBe(first.id);
  const race = await cross();
  const outcomes = await Promise.allSettled([
    assignCrossGenotype(store.db, authorize, input(race.lotId, first.id)),
    assignCrossGenotype(store.db, authorize, input(race.lotId, second.id)),
  ]);
  expect(outcomes.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  expect(outcomes.filter((r) => r.status === "rejected")).toHaveLength(1);
});
it("excludes ordinary or already assigned lots and refuses absent/foreign lots and genotypes", async () => {
  const g = await genotype();
  const ordinary = await registerLot(store.db, authorize, {
    requestId: randomUUID(),
    stockUnit: "seeds",
  });
  expect(await getCrossGenotypeOptions(store.db, authorize, ordinary.id)).toMatchObject({
    canAssignGenotype: false,
  });
  await expect(assignCrossGenotype(store.db, authorize, input(ordinary.id, g.id))).rejects.toThrow(
    "unassigned cross offspring",
  );
  const [otherCollection] = await store.db
    .insert(s.seedCollections)
    .values({ organizationId: "assignment-other", name: "Other" })
    .returning();
  const otherAuth = seedAuthorization(
    store.db,
    async () => actor,
    () => ({
      SEEDS_PILOT: JSON.stringify({
        organizationId: otherCollection.organizationId,
        userIds: [actor.id],
      }),
    }),
  );
  const foreignGenotype = await registerGenotype(store.db, otherAuth, {
    requestId: randomUUID(),
    name: "Foreign",
  });
  const foreignChild = await recordCross(store.db, otherAuth, crossInput());
  const child = await cross();
  await expect(
    assignCrossGenotype(store.db, authorize, input(child.lotId, foreignGenotype.id)),
  ).rejects.toThrow("not found");
  for (const id of [randomUUID(), foreignChild.lotId]) {
    await expect(getCrossGenotypeOptions(store.db, authorize, id)).rejects.toThrow("not found");
    await expect(assignCrossGenotype(store.db, authorize, input(id, g.id))).rejects.toThrow(
      "not found",
    );
  }
  await expect(
    assignCrossGenotype(store.db, authorize, {
      ...input(child.lotId, g.id),
      actorId: actor.id,
    }),
  ).rejects.toThrow();
  await expect(
    assignCrossGenotype(store.db, authorize, {
      ...input(child.lotId, g.id),
      organizationId: JII_SEED_ORGANIZATION,
    }),
  ).rejects.toThrow();
  const already = await registerLot(store.db, authorize, {
    requestId: randomUUID(),
    genotypeId: g.id,
    stockUnit: "seeds",
  });
  expect(await getCrossGenotypeOptions(store.db, authorize, already.id)).toMatchObject({
    canAssignGenotype: false,
  });
  await expect(assignCrossGenotype(store.db, authorize, input(already.id, g.id))).rejects.toThrow(
    "unassigned cross offspring",
  );
});
it("rolls back inline creation, code allocation, event, projection and receipt on a late fact failure", async () => {
  const child = await cross();
  const beforeGenotypes = await store.db.select().from(s.seedGenotypes),
    beforeCounters = await store.db.select().from(s.seedCounters);
  const data = {
    requestId: randomUUID(),
    lotId: child.lotId,
    selection: { kind: "new", genotype: { name: "Must rollback" } },
  };
  await store.inspect`create function public.fail_assignment_fixture() returns trigger language plpgsql as $$begin raise exception 'late assignment fixture'; end$$`;
  await store.inspect`create trigger zz_fail_assignment_fixture before insert on seed_lot_genotype_assignments for each row execute function public.fail_assignment_fixture()`;
  try {
    await expect(assignCrossGenotype(store.db, authorize, data)).rejects.toThrow();
  } finally {
    await store.inspect`drop trigger zz_fail_assignment_fixture on seed_lot_genotype_assignments`;
    await store.inspect`drop function public.fail_assignment_fixture()`;
  }
  expect(await store.db.select().from(s.seedGenotypes)).toEqual(beforeGenotypes);
  expect(await store.db.select().from(s.seedCounters)).toEqual(beforeCounters);
  expect((await lot(child.lotId)).genotypeId).toBeNull();
  expect(
    await store.db
      .select()
      .from(s.seedCommands)
      .where(eq(s.seedCommands.requestId, data.requestId)),
  ).toHaveLength(0);
  expect(
    (await store.db.select().from(s.seedEvents).where(eq(s.seedEvents.lotId, child.lotId))).map(
      (e) => e.kind,
    ),
  ).toEqual(["cross_recorded"]);
  expect((await assignCrossGenotype(store.db, authorize, data)).genotypeId).toBeTruthy();
});
it("protects cross projections and append-only facts at runtime while retaining non-cross lot behavior", async () => {
  const child = await cross(),
    g = await genotype(),
    next = await genotype();
  for (const client of [store.client, store.inspect])
    await expect(
      client`update seed_lots set genotype_id=${g.id} where id=${child.lotId}`,
    ).rejects.toThrow();
  const result = await assignCrossGenotype(store.db, authorize, input(child.lotId, g.id));
  for (const client of [store.client, store.inspect]) {
    await expect(
      client`update seed_lots set genotype_id=${next.id} where id=${child.lotId}`,
    ).rejects.toThrow();
    await expect(
      client`update seed_lots set genotype_id=null where id=${child.lotId}`,
    ).rejects.toThrow();
    await expect(
      client`update seed_lot_genotype_assignments set genotype_id=${next.id} where id=${result.assignmentId}`,
    ).rejects.toThrow();
    await expect(
      client`delete from seed_lot_genotype_assignments where id=${result.assignmentId}`,
    ).rejects.toThrow();
  }
  await expect(store.client`truncate seed_lot_genotype_assignments`).rejects.toMatchObject({
    code: "42501",
  });
  const ordinary = await registerLot(store.db, authorize, {
    requestId: randomUUID(),
    genotypeId: g.id,
    stockUnit: "seeds",
  });
  await store.db
    .update(s.seedLots)
    .set({ genotypeId: next.id })
    .where(eq(s.seedLots.id, ordinary.id));
  expect((await lot(ordinary.id)).genotypeId).toBe(next.id);
});
it("rejects mismatched cross, receipt, event and genotype scope at the database boundary", async () => {
  const child = await cross(),
    otherChild = await cross(),
    g = await genotype();
  const scope = await authorize.read();
  const own = {
    organizationId: scope.organizationId,
    collectionId: scope.collectionId,
    actorId: scope.actorId,
  };
  const [foreignCollection] = await store.db
    .insert(s.seedCollections)
    .values({ organizationId: "db-assignment-foreign", name: "Foreign" })
    .returning();
  const [foreignGenotype] = await store.db
    .insert(s.seedGenotypes)
    .values({
      ...own,
      organizationId: foreignCollection.organizationId,
      collectionId: foreignCollection.id,
      code: "G-000001",
      name: "Foreign",
    })
    .returning();
  for (const mismatch of ["cross", "receipt", "event", "genotype"] as const) {
    await expect(
      store.db.transaction(async (tx) => {
        const id = randomUUID(),
          commandId = randomUUID();
        const genotypeId = mismatch === "genotype" ? foreignGenotype.id : g.id;
        await tx.insert(s.seedCommands).values({
          ...own,
          id: commandId,
          requestId: randomUUID(),
          kind: "lot_genotype_assigned",
          payloadHash: "0".repeat(64),
          result: {
            assignmentId: id,
            lotId: child.lotId,
            genotypeId: mismatch === "receipt" ? randomUUID() : genotypeId,
          },
        });
        await tx.insert(s.seedEvents).values({
          ...own,
          id,
          lotId: child.lotId,
          kind: "lot_genotype_assigned",
          payload: {
            assignmentId: id,
            genotypeId,
            createdGenotype: mismatch === "event",
          },
        });
        await tx.insert(s.seedLotGenotypeAssignments).values({
          ...own,
          id,
          commandId,
          crossId: mismatch === "cross" ? otherChild.harvestId : child.harvestId,
          lotId: child.lotId,
          genotypeId,
          createdGenotype: false,
        });
      }),
    ).rejects.toThrow();
    expect((await lot(child.lotId)).genotypeId).toBeNull();
  }
  expect(
    await store.db
      .select()
      .from(s.seedLotGenotypeAssignments)
      .where(eq(s.seedLotGenotypeAssignments.lotId, child.lotId)),
  ).toHaveLength(0);
});
it("rechecks closed or banned authority before replay", async () => {
  const child = await cross(),
    g = await genotype(),
    data = input(child.lotId, g.id);
  await assignCrossGenotype(store.db, authorize, data);
  const original = environment;
  environment = { SEEDS_PILOT: "" };
  try {
    await expect(assignCrossGenotype(store.db, authorize, data)).rejects.toThrow(
      "Seeds are unavailable",
    );
  } finally {
    environment = original;
  }
  await store.db.update(s.user).set({ banned: true }).where(eq(s.user.id, actor.id));
  try {
    await expect(assignCrossGenotype(store.db, authorize, data)).rejects.toThrow(
      "Seeds are unavailable",
    );
  } finally {
    await store.db.update(s.user).set({ banned: false }).where(eq(s.user.id, actor.id));
  }
});
it("exports assignment actions structurally and reviewed actor erasure preserves all links and projections", async () => {
  const child = await cross(),
    g = await genotype(),
    result = await assignCrossGenotype(store.db, authorize, input(child.lotId, g.id));
  const before = await store.db.select().from(s.seedLotGenotypeAssignments);
  const actions = await personalSeedActions(store.db, actor.id);
  expect(
    actions.actions
      .find((group) => group.table === "seed_lot_genotype_assignments")
      ?.records.map((r) => r.id),
  ).toContain(result.assignmentId);
  expect(JSON.stringify(actions)).not.toContain("Assigned line");
  const caseId = randomUUID(),
    tombstone = `erased:${caseId}`;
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
  await domainTransaction(drizzle(store.inspect, { schema: s }), (tx) =>
    redactSeedActors(tx, actor.id, caseId, tombstone),
  );
  const strip = (rows: typeof before) => rows.map(({ actorId: _, ...rest }) => rest);
  expect(strip(await store.db.select().from(s.seedLotGenotypeAssignments))).toEqual(strip(before));
  expect((await lot(child.lotId)).genotypeId).toBe(g.id);
  expect(
    (await getLotHistory(store.db, authorize, child.lotId)).events.find(
      (e) => e.id === result.assignmentId,
    )?.actorName,
  ).toBe("Erased account");
  expect(await store.inspect`select * from privacy_owner.seed_history_redactions`).toHaveLength(0);
});
