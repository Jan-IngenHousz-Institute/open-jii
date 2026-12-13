import { eq, getTableName } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";

import * as s from "../../../../db/schema.ts";
import { testDatabase } from "../../../../testing/database.ts";
import { runApprovedErasure } from "../../application/services/privacy-owner.server.ts";
import { exportPersonalData } from "./personal-data.repository.server.ts";
import { assertSeedPrivacyReview, authoredSeedTables } from "./seeds-privacy.repository.server.ts";

let store: Awaited<ReturnType<typeof testDatabase>>;
const subject = "seed-privacy-subject";
const other = "seed-privacy-other";
const admin = "seed-privacy-admin";
const caseId = randomUUID();
const tables = authoredSeedTables;
const fixtureTables = [
  s.seedHarvests,
  s.seedLotParents,
  s.seedGenotypes,
  s.seedLots,
  s.seedPackets,
  s.seedPlaces,
  s.seedEvents,
  s.seedCommands,
  s.seedStockMovements,
  s.seedImports,
  s.seedTrials,
  s.seedPlots,
  s.seedSowingDrafts,
  s.seedSowings,
  s.seedSowingCancellations,
];
const fixtureNames = new Set<string>(fixtureTables.map(getTableName));
let otherEvent: string;
beforeAll(async () => {
  store = await testDatabase(4, true);
  await store.db.insert(s.user).values(
    [subject, other, admin].map((id) => ({
      id,
      name: id,
      email: `${id}@example.test`,
      accessStatus: "approved",
      role: id === admin ? "admin" : "user",
    })),
  );
  const [collection] = await store.db.select().from(s.seedCollections);
  const owner = {
    organizationId: collection.organizationId,
    collectionId: collection.id,
    actorId: subject,
  };
  const [genotype] = await store.db
    .insert(s.seedGenotypes)
    .values({ ...owner, code: "001", name: "Confidential genotype" })
    .returning();
  const [lot] = await store.db
    .insert(s.seedLots)
    .values({ ...owner, code: "001", genotypeId: genotype.id })
    .returning();
  const [place] = await store.db
    .insert(s.seedPlaces)
    .values({ ...owner, name: "Confidential place", kind: "room" })
    .returning();
  const [packet] = await store.db
    .insert(s.seedPackets)
    .values({
      ...owner,
      code: "001",
      labelCode: "S01234567",
      lotId: lot.id,
      placeId: place.id,
      stockUnit: "grams",
      balance: "1.234",
    })
    .returning();
  await store.db.insert(s.seedEvents).values({
    ...owner,
    kind: "lot_created",
    lotId: lot.id,
    packetId: packet.id,
    // Preserve legacy structural account references; new writers use actor_id.
    payload: { lotId: lot.id, userId: subject },
  });
  const [event] = await store.db
    .insert(s.seedEvents)
    .values({
      ...owner,
      actorId: other,
      kind: "lot_viewed",
      lotId: lot.id,
      payload: { personalData: "Other person's private notes" },
    })
    .returning();
  otherEvent = event.id;
  const [command] = await store.db
    .insert(s.seedCommands)
    .values({
      ...owner,
      requestId: randomUUID(),
      kind: "lot_create",
      payloadHash: "hash",
      result: { lotId: lot.id },
    })
    .returning();
  const [trial] = await store.db
    .insert(s.seedTrials)
    .values({
      ...owner,
      code: "T-000001",
      name: "Confidential trial",
      season: "Spring",
      site: "Greenhouse",
    })
    .returning();
  const [plot] = await store.db
    .insert(s.seedPlots)
    .values({ ...owner, trialId: trial.id, identifier: "001", replicate: "01" })
    .returning();
  const [sowing] = await store.db
    .insert(s.seedSowings)
    .values({
      ...owner,
      plotId: plot.id,
      packetId: packet.id,
      commandId: command.id,
      amount: "0.1",
      stockUnit: "grams",
      sownOn: "2026-11-13",
    })
    .returning();
  await store.db.insert(s.seedSowingCancellations).values({
    ...owner,
    sowingId: sowing.id,
    commandId: command.id,
    returnedAmount: "0",
    reason: "Trial cancelled",
  });
  await store.db.insert(s.seedSowingDrafts).values({
    ...owner,
    plotId: plot.id,
    packetId: packet.id,
    amount: "0.2",
    stockUnit: "grams",
    sownOn: "2026-11-14",
  });
  await store.db.insert(s.seedStockMovements).values({
    ...owner,
    packetId: packet.id,
    commandId: command.id,
    kind: "receipt",
    unit: "grams",
    delta: "1.234",
    before: null,
    after: "1.234",
    reason: "Opening stock",
  });
  await store.db.insert(s.seedImports).values({
    ...owner,
    commandId: command.id,
    digest: "a".repeat(64),
    formatVersion: "seed-csv-v1",
    rowCount: 1,
    rowIds: [{ lotId: lot.id, packetId: packet.id }],
  });
  const [childLot] = await store.db
    .insert(s.seedLots)
    .values({ ...owner, actorId: other, code: "L-private-harvest" })
    .returning();
  const [childPacket] = await store.db
    .insert(s.seedPackets)
    .values({
      ...owner,
      actorId: other,
      lotId: childLot.id,
      code: "P-private-harvest",
      labelCode: "S99999999",
      stockUnit: "grams",
    })
    .returning();
  const [harvest] = await store.db
    .insert(s.seedHarvests)
    .values({
      ...owner,
      commandId: command.id,
      kind: "harvest",
      sourceSowingId: sowing.id,
      lotId: childLot.id,
      packetId: childPacket.id,
      occurredOn: "2026-11-13",
      amount: null,
      stockUnit: "grams",
      movementId: null,
    })
    .returning();
  await store.db.insert(s.seedLotParents).values({
    ...owner,
    harvestId: harvest.id,
    childLotId: childLot.id,
    parentLotId: lot.id,
    role: "sown",
  });
  await store.db.insert(s.privacyRequests).values({
    id: caseId,
    userId: subject,
    kind: "erasure",
    status: "approved",
    decidedBy: admin,
    decisionReason: "Approved test erasure",
  });
});
afterAll(async () => {
  await store?.dispose();
});
it("exports only the member's seed actions, without other authors or confidential free text", async () => {
  const data = await exportPersonalData(store.db, subject);
  expect(data.seeds.actions).toHaveLength(tables.length);
  expect(
    data.seeds.actions.every(
      (group) => group.records.length === (fixtureNames.has(group.table) ? 1 : 0),
    ),
  ).toBe(true);
  const serialized = JSON.stringify(data.seeds);
  expect(serialized).not.toContain(otherEvent);
  expect(serialized).not.toContain("Confidential");
  expect(serialized).not.toContain("Other person's");
  const second = await exportPersonalData(store.db, other);
  expect(
    second.seeds.actions
      .find((group) => group.table === "seed_events")
      ?.records.map((row) => row.id),
  ).toEqual([otherEvent]);
});
it("counts nested seed actions towards the complete personal export limit", async () => {
  for (const maxRecords of [5, 10]) {
    await expect(
      exportPersonalData(store.db, subject, {
        maxRecords,
        maxBytes: 1024 * 1024,
      }),
    ).rejects.toThrow("download limit");
  }
  const complete = await exportPersonalData(store.db, subject, {
    maxRecords: 5 + fixtureTables.length,
    maxBytes: 1024 * 1024,
  });
  expect(complete.schemaVersion).toBe(3);
  expect(complete.seeds.actions.reduce((count, group) => count + group.records.length, 0)).toBe(
    fixtureTables.length,
  );
});

it("does not let the runtime login perform seed erasure", async () => {
  await expect(runApprovedErasure(store.db, caseId, admin, true)).rejects.toThrow(
    "offline database owner",
  );
});
it("approved owner erasure pseudonymizes every seed actor and retains amounts, identities and history", async () => {
  const before = await Promise.all(
    tables.map((table) => store.db.select().from(table).where(eq(table.actorId, subject))),
  );
  const ownerDb = drizzle(store.inspect, { schema: s });
  const preview = await runApprovedErasure(ownerDb, caseId, admin, false);
  expect(preview.seedActors).toBe(fixtureTables.length);
  await runApprovedErasure(ownerDb, caseId, admin, true);
  const [audit] = await store.client`select payload from events where kind='privacy_erased'`;
  expect(audit.payload.seedActorsRedacted).toBe(fixtureTables.length);
  expect(await store.db.select().from(s.user).where(eq(s.user.id, subject))).toHaveLength(0);
  for (const [index, table] of tables.entries()) {
    const after = await store.db
      .select()
      .from(table)
      .where(eq(table.actorId, `erased:${caseId}`));
    expect(after.map(({ actorId: _, ...row }) => row)).toEqual(
      before[index].map(({ actorId: _, ...row }) => row),
    );
  }
  expect(await store.inspect`select * from privacy_owner.seed_history_redactions`).toHaveLength(0);
  expect(
    await store.db.select().from(s.seedEvents).where(eq(s.seedEvents.id, otherEvent)),
  ).toHaveLength(1);
});

it("requires manual review instead of silently retaining identifying seed free text", async () => {
  const id = "seed-manual-review-subject";
  const request = randomUUID();
  await store.db.insert(s.user).values({
    id,
    name: "Review Subject",
    email: "review-subject@example.test",
    accessStatus: "approved",
  });
  await store.db.insert(s.privacyRequests).values({
    id: request,
    userId: id,
    kind: "erasure",
    status: "approved",
    decidedBy: admin,
    decisionReason: "Review test",
  });
  const [collection] = await store.db.select().from(s.seedCollections);
  await store.db.insert(s.seedGenotypes).values({
    organizationId: collection.organizationId,
    collectionId: collection.id,
    actorId: other,
    code: "review",
    name: "Seed from Review Subject",
    sourceReference: "Review Subject",
  });
  const owner = drizzle(store.inspect, { schema: s });
  for (const execute of [false, true]) {
    await expect(runApprovedErasure(owner, request, admin, execute)).rejects.toThrow(
      "Seed protected identifiers or JSON reference the subject; manual review required",
    );
  }
  expect(await store.db.select().from(s.user).where(eq(s.user.id, id))).toHaveLength(1);
});

it("registers every seed table with a user FK in the privacy registry", async () => {
  const discovered =
    await store.client`select distinct c.relname from pg_constraint fk join pg_class c on c.oid=fk.conrelid where fk.contype='f' and fk.confrelid='public.user'::regclass and c.relnamespace='public'::regnamespace and c.relname like 'seed_%'`;
  expect(discovered.map((row) => row.relname).sort()).toEqual(
    authoredSeedTables.map(getTableName).sort(),
  );
});

it("matches literal aliases and Unicode word boundaries during seed text review", async () => {
  const [collection] = await store.db.select().from(s.seedCollections);
  await store.db.insert(s.seedGenotypes).values({
    organizationId: collection.organizationId,
    collectionId: collection.id,
    actorId: other,
    code: "literal-alias",
    name: "Line from Researcher (A+B).",
    sourceReference: "Line from Researcher (A+B).",
  });
  await expect(assertSeedPrivacyReview(store.db, ["Researcher (A+B)."])).rejects.toThrow(
    "manual review required",
  );
  await expect(assertSeedPrivacyReview(store.db, ["Confidential geno"])).resolves.toBeUndefined();
});

it("blocks silent erasure when trial references or literal plot match keys identify the subject", async () => {
  const [collection] = await store.db.select().from(s.seedCollections);
  const owner = {
    organizationId: collection.organizationId,
    collectionId: collection.id,
    actorId: other,
  };
  const [trial] = await store.db
    .insert(s.seedTrials)
    .values({
      ...owner,
      code: "T-protected-review",
      name: "Trial",
      season: "Spring",
      site: "Lab",
      experimentReference: "Opaque Trial Subject",
    })
    .returning();
  await store.db.insert(s.seedPlots).values({
    ...owner,
    trialId: trial.id,
    identifier: "Plot Match Subject",
    replicate: "Replicate Match Subject",
  });
  for (const alias of ["Opaque Trial Subject", "Plot Match Subject", "Replicate Match Subject"])
    await expect(assertSeedPrivacyReview(store.db, [alias])).rejects.toThrow(
      "manual review required",
    );
});

it("redacts reviewed trial descriptions and cancellation reasons without changing joins, authors or sowing facts", async () => {
  const id = "trial-text-review-subject";
  const request = randomUUID();
  await store.db.insert(s.user).values({
    id,
    name: "Trial Text Person",
    email: "trial-text@example.test",
    accessStatus: "approved",
  });
  await store.db.insert(s.privacyRequests).values({
    id: request,
    userId: id,
    kind: "erasure",
    status: "approved",
    decidedBy: admin,
    decisionReason: "Review descriptive trial text only",
  });
  const [collection] = await store.db.select().from(s.seedCollections);
  const scope = {
    organizationId: collection.organizationId,
    collectionId: collection.id,
    actorId: other,
  };
  const [packet] = await store.db.select().from(s.seedPackets);
  const [command] = await store.db.select().from(s.seedCommands);
  const [trial] = await store.db
    .insert(s.seedTrials)
    .values({
      ...scope,
      code: "T-text-review",
      name: "Trial Text Person trial",
      season: "Trial Text Person season",
      site: "Trial Text Person site",
      experimentReference: "experiment:opaque",
    })
    .returning();
  const [plot] = await store.db
    .insert(s.seedPlots)
    .values({
      ...scope,
      trialId: trial.id,
      identifier: "00042",
      replicate: "01",
    })
    .returning();
  const [sowing] = await store.db
    .insert(s.seedSowings)
    .values({
      ...scope,
      plotId: plot.id,
      packetId: packet.id,
      commandId: command.id,
      amount: "0.125",
      stockUnit: "grams",
      sownOn: "2026-11-13",
    })
    .returning();
  const [cancellation] = await store.db
    .insert(s.seedSowingCancellations)
    .values({
      ...scope,
      sowingId: sowing.id,
      commandId: command.id,
      returnedAmount: "0.025",
      reason: "Returned by Trial Text Person",
    })
    .returning();
  const owner = drizzle(store.inspect, { schema: s });
  await expect(runApprovedErasure(owner, request, admin, false)).resolves.toMatchObject({
    seedTextRows: 2,
  });
  await runApprovedErasure(owner, request, admin, true);
  const tombstone = `erased:${request}`;
  expect(
    (await store.db.select().from(s.seedTrials).where(eq(s.seedTrials.id, trial.id)))[0],
  ).toEqual({
    ...trial,
    name: `${tombstone} trial`,
    season: `${tombstone} season`,
    site: `${tombstone} site`,
  });
  expect(
    (
      await store.db
        .select()
        .from(s.seedSowingCancellations)
        .where(eq(s.seedSowingCancellations.id, cancellation.id))
    )[0],
  ).toEqual({
    ...cancellation,
    reason: `Returned by ${tombstone}`,
  });
  expect((await store.db.select().from(s.seedPlots).where(eq(s.seedPlots.id, plot.id)))[0]).toEqual(
    plot,
  );
  expect(
    (await store.db.select().from(s.seedSowings).where(eq(s.seedSowings.id, sowing.id)))[0],
  ).toEqual(sowing);
  expect(await store.inspect`select * from privacy_owner.seed_text_redactions`).toHaveLength(0);
});
