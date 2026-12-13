import { eq, getTableName } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";

import * as s from "../../../../../db/schema.ts";
import { testDatabase } from "../../../../../testing/database.ts";
import { runApprovedErasure } from "../../../../privacy/application/services/privacy-owner.server.ts";
import { exportPersonalData } from "../../../../privacy/infrastructure/repositories/personal-data.repository.server.ts";
import {
  authoredSeedTables,
  planSeedTextRedactions,
} from "../../../../privacy/infrastructure/repositories/seeds-privacy.repository.server.ts";
import { seedImportColumns, seedImportTemplate } from "../../../core/models/import.ts";
import type { SeedAuthorization } from "../../services/seed-authorization.server.ts";
import { seedAuthorization } from "../../services/seed-authorization.server.ts";
import { previewImport } from "../preview-import/preview-import.server.ts";
import { commitImport } from "./commit-import.server.ts";

let store: Awaited<ReturnType<typeof testDatabase>>;
let auth: SeedAuthorization;
let otherAuthorization: SeedAuthorization;
let owner: { organizationId: string; collectionId: string; actorId: string };
const actorId = "import-pilot";
const cell = (v: string) => `"${v.replaceAll('"', '""')}"`;
function csv(...rows: Partial<Record<string, string>>[]) {
  return (
    seedImportTemplate +
    rows.map((r) => seedImportColumns.map((k) => cell(r[k] ?? "")).join(",")).join("\n") +
    "\n"
  );
}
function row(code: string, extras: Partial<Record<string, string>> = {}) {
  return { lot_code: code, packet_code: `P-${code}`, unit: "grams", ...extras };
}
async function snapshot() {
  return Promise.all(
    [
      s.seedGenotypes,
      s.seedLots,
      s.seedPackets,
      s.seedCommands,
      s.seedStockMovements,
      s.seedEvents,
      s.seedImports,
    ].map(async (table) =>
      (await store.db.select().from(table)).sort((a, b) => a.id.localeCompare(b.id)),
    ),
  );
}
async function commit(text: string) {
  const preview = await previewImport(store.db, auth, { text });
  return commitImport(store.db, auth, {
    text,
    previewHash: preview.previewHash,
    requestId: randomUUID(),
  });
}
beforeAll(async () => {
  store = await testDatabase(5, true);
  await store.db.insert(s.user).values(
    [actorId, "other-importer"].map((id) => ({
      id,
      name: "Import fixture",
      email: `${id}@example.test`,
      accessStatus: "approved",
    })),
  );
  const [collection] = await store.db.select().from(s.seedCollections);
  owner = {
    organizationId: collection.organizationId,
    collectionId: collection.id,
    actorId,
  };
  auth = seedAuthorization(
    store.db,
    async () => ({ id: actorId, accessStatus: "approved" }),
    () => ({
      SEEDS_PILOT: JSON.stringify({
        organizationId: owner.organizationId,
        userIds: [actorId],
      }),
    }),
  );
  await store.db
    .insert(s.seedCollections)
    .values({ organizationId: "import-other-org", name: "Other collection" });
  otherAuthorization = seedAuthorization(
    store.db,
    async () => ({ id: "other-importer", accessStatus: "approved" }),
    () => ({
      SEEDS_PILOT: JSON.stringify({
        organizationId: "import-other-org",
        userIds: ["other-importer"],
      }),
    }),
  );
  const [room] = await store.db
    .insert(s.seedPlaces)
    .values({ ...owner, name: "Room A", kind: "room" })
    .returning();
  const [cabinet] = await store.db
    .insert(s.seedPlaces)
    .values({ ...owner, name: "Cabinet 1", kind: "cabinet", parentId: room.id })
    .returning();
  await store.db
    .insert(s.seedPlaces)
    .values({ ...owner, name: "Box 01", kind: "box", parentId: cabinet.id });
});
afterAll(async () => {
  await store?.dispose();
});

it("previews every row without writes and marks both duplicate codes and missing units", async () => {
  const text = csv(row("DUP"), row("DUP"), row("NO-UNIT", { unit: "" }));
  const before = await snapshot();
  const preview = await previewImport(store.db, auth, { text });
  expect(preview.rows.map((r) => r.state)).toEqual(["error", "error", "error"]);
  expect(preview.rows[0].errors).toContain("Duplicate lot_code in this file");
  expect(preview.rows[2].row).toBe(6);
  await expect(
    commitImport(store.db, auth, {
      text,
      previewHash: preview.previewHash,
      requestId: randomUUID(),
    }),
  ).rejects.toThrow("row errors");
  expect(await snapshot()).toEqual(before);
});
it("imports exact identities and origins, one packet per lot, unknown/zero stock, and a single structural receipt", async () => {
  const text = csv(
    row("Lot-001a", {
      genotype_code: "G-001a",
      genotype_name: "Line A",
      opening_amount: "1.250",
      origin_plot: " 001a ",
      origin_replicate: "01",
      storage_room: "Room A",
      storage_cabinet: "Cabinet 1",
      storage_box: "Box 01",
    }),
    row("Lot-002", { genotype_code: "G-001a", opening_amount: "0" }),
    row("Lot-003", { unit: "seeds" }),
  );
  const preview = await previewImport(store.db, auth, { text });
  expect(preview.rows.every((r) => r.state === "new")).toBe(true);
  const input = {
    text,
    previewHash: preview.previewHash,
    requestId: randomUUID(),
  };
  const saved = await commitImport(store.db, auth, input);
  expect(saved).toMatchObject({
    newLots: 3,
    newGenotypes: 1,
    openingMovements: 2,
    matchedLots: 0,
    alreadyImported: false,
  });
  const lots = await store.db.select().from(s.seedLots);
  const lot = lots.find((l) => l.code === "Lot-001a");
  expect(lot).toMatchObject({
    originPlot: " 001a ",
    originReplicate: "01",
    originYear: null,
    originTrial: null,
  });
  const packets = await store.db.select().from(s.seedPackets);
  expect(packets.filter((p) => p.lotId === lot?.id)).toHaveLength(1);
  expect(packets.find((p) => p.code === "P-Lot-001a")?.balance).toBe("1.250");
  expect(packets.find((p) => p.code === "P-Lot-002")?.balance).toBe("0.000");
  expect(packets.find((p) => p.code === "P-Lot-003")).toMatchObject({
    balance: null,
    placeId: null,
    stockUnit: "seeds",
  });
  const commands = await store.db.select().from(s.seedCommands);
  expect(commands).toHaveLength(1);
  const placementEvents = await store.db
    .select()
    .from(s.seedEvents)
    .where(eq(s.seedEvents.kind, "packet_moved"));
  expect(placementEvents).toHaveLength(1);
  const placedPacket = packets.find((p) => p.code === "P-Lot-001a");
  expect(placementEvents[0]).toMatchObject({
    ...owner,
    lotId: lot?.id,
    packetId: placedPacket?.id,
    reason: "Initial placement from seed import",
    payload: {
      fromPlaceId: null,
      toPlaceId: placedPacket?.placeId,
      commandId: commands[0].id,
    },
  });
  expect(placementEvents[0].createdAt).toBeInstanceOf(Date);
  const facts = await store.db.select().from(s.seedImports);
  expect(facts).toHaveLength(1);
  expect(JSON.stringify(facts[0])).not.toContain("Line A");
  expect(JSON.stringify(facts[0])).not.toContain("Lot-001a");
  const before = await snapshot();
  expect(await commitImport(store.db, auth, input)).toEqual(saved);
  expect(await snapshot()).toEqual(before);
  const repeated = await previewImport(store.db, auth, { text });
  expect(repeated.alreadyImported).toBe(true);
  expect(repeated.rows.every((r) => r.state === "matching")).toBe(true);
  expect(await commitImport(store.db, auth, { ...input, requestId: randomUUID() })).toMatchObject({
    importId: saved.importId,
    alreadyImported: true,
    openingMovements: 0,
  });
  expect(await store.db.select().from(s.seedStockMovements)).toHaveLength(2);
  expect(
    await store.db.select().from(s.seedEvents).where(eq(s.seedEvents.kind, "packet_moved")),
  ).toHaveLength(1);
  expect(await store.db.select().from(s.seedImports)).toHaveLength(1);
  await expect(
    commitImport(store.db, auth, { ...input, text: csv(row("DIFFERENT")) }),
  ).rejects.toThrow("different input");
});
it("matches existing records without overwriting or adding opening stock from a different file", async () => {
  const text = csv(row("Lot-001a"));
  const preview = await previewImport(store.db, auth, { text });
  expect(preview.rows[0].state).toBe("matching");
  expect((await commit(text)).newLots).toBe(0);
  for (const change of [
    { opening_amount: "1.25" },
    { origin_plot: "different" },
    { unit: "seeds" },
    { packet_code: "other" },
  ]) {
    expect(
      (
        await previewImport(store.db, auth, {
          text: csv(row("Lot-001a", change)),
        })
      ).rows[0].state,
    ).toBe("error");
  }
});
it("rejects a changed preview when an identity appears between preview and commit", async () => {
  const text = csv(row("STALE", { genotype_code: "G-STALE", genotype_name: "Stale fixture" }));
  const preview = await previewImport(store.db, auth, { text });
  await store.db
    .insert(s.seedGenotypes)
    .values({ ...owner, code: "G-STALE", name: "Stale fixture" });
  const before = await snapshot();
  await expect(
    commitImport(store.db, auth, {
      text,
      previewHash: preview.previewHash,
      requestId: randomUUID(),
    }),
  ).rejects.toThrow("preview changed");
  expect(await snapshot()).toEqual(before);
  expect((await commit(text)).newLots).toBe(1);
});
it("resolves each exact storage level and refuses foreign or ambiguous paths", async () => {
  const text = csv(row("FOREIGN", { storage_room: "Room A" }));
  expect(
    (await previewImport(store.db, otherAuthorization, { text })).rows[0].errors.join(),
  ).toContain("missing or ambiguous");
  await store.db.insert(s.seedPlaces).values({ ...owner, name: "Duplicate", kind: "room" });
  await store.db.insert(s.seedPlaces).values({ ...owner, name: "Duplicate", kind: "room" });
  expect(
    (
      await previewImport(store.db, auth, {
        text: csv(row("AMBIG", { storage_room: "Duplicate" })),
      })
    ).rows[0].state,
  ).toBe("error");
  const plain = csv(row("Lot-001a"));
  const p = await previewImport(store.db, otherAuthorization, { text: plain });
  expect(p.rows[0].state).toBe("new");
  await commitImport(store.db, otherAuthorization, {
    text: plain,
    previewHash: p.previewHash,
    requestId: randomUUID(),
  });
});
it("rolls back every core row, receipt, balance and event on a late database failure", async () => {
  await store.inspect.unsafe(
    `create function import_test_failure() returns trigger language plpgsql as $$ begin if new.kind = 'seed_imported' then raise exception 'fixture failure'; end if; return new; end $$`,
  );
  await store.inspect.unsafe(
    `create trigger import_test_failure before insert on seed_events for each row execute function import_test_failure()`,
  );
  const before = await snapshot();
  try {
    await expect(
      commit(
        csv(
          row("ROLLBACK-A", { opening_amount: "1", storage_room: "Room A" }),
          row("ROLLBACK-B", { opening_amount: "0" }),
        ),
      ),
    ).rejects.toThrow();
    expect(await snapshot()).toEqual(before);
  } finally {
    await store.inspect.unsafe("drop trigger import_test_failure on seed_events");
    await store.inspect.unsafe("drop function import_test_failure()");
  }
});
it("serializes concurrent same-file requests without duplicating stock", async () => {
  const text = csv(row("CONCURRENT", { opening_amount: "2" })),
    preview = await previewImport(store.db, auth, { text });
  const before = (await store.db.select().from(s.seedStockMovements)).length;
  const results = await Promise.all(
    [1, 2].map(() =>
      commitImport(store.db, auth, {
        text,
        previewHash: preview.previewHash,
        requestId: randomUUID(),
      }),
    ),
  );
  expect(results.map((r) => r.alreadyImported).sort()).toEqual([false, true]);
  expect((await store.db.select().from(s.seedStockMovements)).length).toBe(before + 1);
});
it("rechecks the acting membership and denies runtime or owner history edits", async () => {
  const text = csv(row("REVOKED")),
    preview = await previewImport(store.db, auth, { text });
  await store.inspect`update "user" set access_status='revoked' where id=${actorId}`;
  const before = await snapshot();
  await expect(
    commitImport(store.db, auth, {
      text,
      previewHash: preview.previewHash,
      requestId: randomUUID(),
    }),
  ).rejects.toThrow();
  expect(await snapshot()).toEqual(before);
  await store.inspect`update "user" set access_status='approved' where id=${actorId}`;
  const [fact] = await store.db.select().from(s.seedImports);
  await expect(
    store.db.update(s.seedImports).set({ rowCount: 1 }).where(eq(s.seedImports.id, fact.id)),
  ).rejects.toThrow();
  await expect(
    store.db.delete(s.seedImports).where(eq(s.seedImports.id, fact.id)),
  ).rejects.toThrow();
  await expect(
    store.inspect`update seed_imports set digest=${"a".repeat(64)} where id=${fact.id}`,
  ).rejects.toThrow();
});

it("exports only the importer’s structural action and preserves all imported facts during approved owner erasure", async () => {
  const facts = await store.db.select().from(s.seedImports);
  const ownFacts = facts.filter((fact) => fact.actorId === actorId);
  const foreignFact = facts.find((fact) => fact.actorId !== actorId);
  expect(ownFacts.length).toBeGreaterThan(0);
  expect(foreignFact).toBeDefined();
  const data = await exportPersonalData(store.db, actorId);
  const actions = data.seeds.actions.find((group) => group.table === "seed_imports");
  expect(actions?.records.map((record) => record.id).sort()).toEqual(
    ownFacts.map((fact) => fact.id).sort(),
  );
  expect(JSON.stringify(actions)).not.toContain(foreignFact?.id);
  for (const forbidden of ["digest", "rowIds", "Line A", "Lot-001a", "Box 01"])
    expect(JSON.stringify(actions)).not.toContain(forbidden);

  const admin = "import-privacy-admin",
    caseId = randomUUID();
  await store.db.insert(s.user).values({
    id: admin,
    name: "Independent administrator",
    email: "import-admin@example.invalid",
    role: "admin",
    accessStatus: "approved",
  });
  await store.db.insert(s.privacyRequests).values({
    id: caseId,
    userId: actorId,
    kind: "erasure",
    status: "approved",
    decidedBy: admin,
    decisionReason: "Synthetic import preservation proof",
  });
  const before = await snapshot();
  await expect(runApprovedErasure(store.db, caseId, admin, true)).rejects.toThrow(
    "offline database owner",
  );
  expect(await snapshot()).toEqual(before);
  const ownerDb = drizzle(store.inspect, { schema: s });
  const preview = await runApprovedErasure(ownerDb, caseId, admin, false);
  expect(preview.seedActors).toBeGreaterThanOrEqual(ownFacts.length);
  expect(await snapshot()).toEqual(before);
  await runApprovedErasure(ownerDb, caseId, admin, true);
  const after = await snapshot();
  for (const [index, rows] of before.entries()) {
    expect(after[index]).toEqual(
      rows.map((row) => ({
        ...row,
        actorId: row.actorId === actorId ? `erased:${caseId}` : row.actorId,
      })),
    );
  }
  const remaining = await store.db.select().from(s.seedImports);
  for (const fact of ownFacts)
    expect(remaining.find((row) => row.id === fact.id)).toEqual({
      ...fact,
      actorId: `erased:${caseId}`,
    });
  expect(authoredSeedTables.map(getTableName)).toContain("seed_imports");
});

it("requires manual review when unexpected import row JSON contains a known personal identifier", async () => {
  const ownerDb = drizzle(store.inspect, { schema: s });
  const [fact] = await store.db.select().from(s.seedImports);
  const [command] = await store.db.select().from(s.seedCommands);
  const before = await snapshot();
  await expect(
    ownerDb.transaction(async (tx) => {
      const commandId = randomUUID();
      await tx
        .insert(s.seedCommands)
        .values({ ...command, id: commandId, requestId: randomUUID() });
      await tx.insert(s.seedImports).values({
        ...fact,
        id: randomUUID(),
        commandId,
        digest: "f".repeat(64),
        rowCount: 1,
        rowIds: [{ unexpected: "known-person@example.invalid" }],
      });
      await planSeedTextRedactions(tx, ["known-person@example.invalid"], "erased:review");
    }),
  ).rejects.toThrow("manual review required");
  expect(await snapshot()).toEqual(before);
});
