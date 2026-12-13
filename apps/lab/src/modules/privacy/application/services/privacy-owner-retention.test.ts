import { eq, getTableName } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it, vi } from "vitest";

import * as s from "../../../../db/schema.ts";
import { testDatabase } from "../../../../testing/database.ts";
import { retentionCategories } from "../../core/models/retention.ts";
import { createRetentionManifest } from "../../infrastructure/adapters/retention-manifest.server.ts";
import { seedPrivacyRegistry } from "../../infrastructure/repositories/seeds-privacy-registry.server.ts";
import { runOwnerRetentionCommand } from "./privacy-owner.server.ts";
import { registerRetentionSnapshot } from "./retention-ledger.server.ts";

let store: Awaited<ReturnType<typeof testDatabase>>;
const admin = "runner-admin",
  date = "2020-01-01T00:00:00Z";
const owner = () => drizzle(store.inspect, { schema: s });
const make = (decisions: unknown[]) =>
  createRetentionManifest({
    schemaVersion: 1,
    id: randomUUID(),
    issuedAt: date,
    decisions,
  });
const erase = (subject: string, caseId: string, id = randomUUID()) => ({
  id,
  kind: "erase_account",
  subject: { kind: "account", id: subject },
  caseId,
  categories: [...retentionCategories],
  reason: "Owner approved the complete purpose-based inventory",
  approved: true,
  approvedBy: admin,
  approvedAt: date,
  notBefore: date,
});
async function account(id: string, withCase = true) {
  await store.db.insert(s.user).values({
    id,
    name: `Name ${id}`,
    email: `${id}@example.invalid`,
    accessStatus: "approved",
  });
  const caseId = randomUUID();
  if (withCase)
    await store.db.insert(s.privacyRequests).values({
      id: caseId,
      userId: id,
      kind: "erasure",
      status: "approved",
      decidedBy: admin,
      decisionReason: "Independent reviewed erasure",
    });
  const [collection] = await store.db.select().from(s.seedCollections);
  await store.db.insert(s.seedGenotypes).values({
    organizationId: collection.organizationId,
    collectionId: collection.id,
    actorId: id,
    code: `G-${id}`,
    name: `From Name ${id}`,
  });
  return caseId;
}
async function publicRowCounts() {
  const counts: Record<string, number> = {};
  for (const table of [
    s.user,
    s.privacyRequests,
    s.events,
    ...seedPrivacyRegistry.map((registration) => registration.table),
  ]) {
    const name = getTableName(table);
    counts[name] = (
      await store.inspect.unsafe(`select count(*)::int as n from public."${name}"`)
    )[0].n;
  }
  return counts;
}
beforeAll(async () => {
  store = await testDatabase(5, true);
  await store.db.insert(s.user).values({
    id: admin,
    name: "Operator",
    email: "runner-admin@example.invalid",
    accessStatus: "approved",
    role: "admin",
  });
});
afterAll(async () => {
  await store?.dispose();
});

it("refuses runtime access to retention and restored-case replay before reading a manifest or writing a snapshot", async () => {
  const before = await publicRowCounts();
  const snapshots =
    await store.inspect`select count(*)::int as n from privacy_owner.retention_sets`;
  const reader = vi.fn(async () => {
    throw new Error("Runtime must not read owner manifests");
  });
  for (const execute of [false, true]) {
    const expected = {
      schemaVersion: 1 as const,
      objectVersion: "runtime-denied",
      manifestDigest: "0".repeat(64),
    };
    await expect(
      runOwnerRetentionCommand(
        store.db,
        {
          operation: "replay",
          manifestId: randomUUID(),
          operatorId: admin,
          execute,
          expected,
        },
        reader,
      ),
    ).rejects.toThrow("offline database owner");
    await expect(
      runOwnerRetentionCommand(
        store.db,
        execute
          ? {
              operation: "retention",
              decisionSetId: randomUUID(),
              operatorId: admin,
              execute: true,
              expected,
            }
          : {
              operation: "retention",
              decisionSetId: randomUUID(),
              operatorId: admin,
              execute: false,
            },
        reader,
      ),
    ).rejects.toThrow("offline database owner");
  }
  expect(reader).not.toHaveBeenCalled();
  expect(await publicRowCounts()).toEqual(before);
  expect(await store.inspect`select count(*)::int as n from privacy_owner.retention_sets`).toEqual(
    snapshots,
  );
});

it("freezes first-preview content, binds execution, executes atomically and keeps review dates as monitoring", async () => {
  const subject = "runner-first",
    caseId = await account(subject),
    personId = randomUUID();
  await store.db.insert(s.people).values({ id: personId, name: "Retained contact" });
  const source = make([
    erase(subject, caseId),
    {
      id: randomUUID(),
      kind: "retain",
      subject: { kind: "person", id: personId },
      categories: ["contacts"],
      reason: "A documented purpose still requires retention",
      approved: true,
      approvedBy: admin,
      approvedAt: date,
      reviewAt: "2021-01-01T00:00:00Z",
    },
  ]);
  const reader = vi.fn(async () => ({
    ...source,
    objectVersion: "version-first",
  }));
  const command = {
    operation: "retention" as const,
    decisionSetId: source.manifest.id,
    operatorId: admin,
    execute: false as const,
  };
  const before = await publicRowCounts();
  const preview = await runOwnerRetentionCommand(owner(), command, reader);
  expect(await publicRowCounts()).toEqual(before);
  expect(preview).toMatchObject({
    operation: "retention",
    execute: false,
    accountErasures: 1,
    retained: 1,
    decisions: 2,
    seedTextRows: 1,
  });
  const expected = {
    schemaVersion: 1 as const,
    objectVersion: preview.objectVersion,
    manifestDigest: preview.manifestDigest,
  };
  expect(await runOwnerRetentionCommand(owner(), command, reader)).toEqual(preview);
  expect(reader).toHaveBeenCalledTimes(1);
  await expect(
    runOwnerRetentionCommand(
      owner(),
      {
        ...command,
        execute: true,
        expected: { ...expected, manifestDigest: "0".repeat(64) },
      },
      reader,
    ),
  ).rejects.toThrow("binding");
  expect(await publicRowCounts()).toEqual(before);
  const completed = await runOwnerRetentionCommand(
    owner(),
    { ...command, execute: true, expected },
    reader,
  );
  expect(completed).toEqual({ ...preview, execute: true });
  expect(reader).toHaveBeenCalledTimes(1);
  const after = await publicRowCounts();
  expect(
    await runOwnerRetentionCommand(owner(), { ...command, execute: true, expected }, reader),
  ).toMatchObject({
    decisions: 2,
    alreadyApplied: 2,
    accountErasures: 0,
    retained: 0,
  });
  expect(await publicRowCounts()).toEqual(after);
  expect((await store.client`select reviews from retention_due_summary`)[0].reviews).toBe(1);
});
it("rolls back an earlier erasure when a later current case no longer permits execution", async () => {
  const first = "runner-atomic-first",
    second = "runner-atomic-second";
  const case1 = await account(first),
    case2 = await account(second);
  const source = make([
    erase(first, case1, "00000000-0000-4000-8000-000000000001"),
    erase(second, case2, "00000000-0000-4000-8000-000000000002"),
  ]);
  const reader = async () => ({ ...source, objectVersion: "version-atomic" });
  const command = {
    operation: "retention" as const,
    decisionSetId: source.manifest.id,
    operatorId: admin,
    execute: false as const,
  };
  const preview = await runOwnerRetentionCommand(owner(), command, reader);
  await store.db
    .update(s.privacyRequests)
    .set({ status: "retained" })
    .where(eq(s.privacyRequests.id, case2));
  const before = await publicRowCounts();
  await expect(
    runOwnerRetentionCommand(
      owner(),
      {
        ...command,
        execute: true,
        expected: {
          schemaVersion: 1,
          objectVersion: preview.objectVersion,
          manifestDigest: preview.manifestDigest,
        },
      },
      reader,
    ),
  ).rejects.toThrow("approved");
  expect(await publicRowCounts()).toEqual(before);
  for (const id of [first, second])
    expect((await store.db.select().from(s.user).where(eq(s.user.id, id)))[0].name).toBe(
      `Name ${id}`,
    );
});
it("replay previews missing cases without subject/seed writes, then reconstructs only that approved case on execute", async () => {
  const subject = "runner-restored",
    caseId = await account(subject, false);
  const source = make([erase(subject, caseId)]);
  const expected = {
    schemaVersion: 1 as const,
    objectVersion: "version-restored",
    manifestDigest: source.digest,
  };
  const reader = vi.fn(async () => ({
    ...source,
    objectVersion: expected.objectVersion,
  }));
  const command = {
    operation: "replay" as const,
    manifestId: source.manifest.id,
    operatorId: admin,
    expected,
    execute: false,
  };

  const before = await publicRowCounts();
  await expect(
    runOwnerRetentionCommand(owner(), { ...command, execute: true }, reader),
  ).rejects.toThrow("immutable preview snapshot");
  expect(reader).not.toHaveBeenCalled();
  expect(await publicRowCounts()).toEqual(before);
  expect(
    await store.inspect`select * from privacy_owner.retention_sets where id=${source.manifest.id}`,
  ).toHaveLength(0);
  expect(
    await store.inspect`select * from privacy_owner.retention_outcomes where decision_id=${source.manifest.decisions[0].id}`,
  ).toHaveLength(0);
  const preview = await runOwnerRetentionCommand(owner(), command, reader);
  expect(await publicRowCounts()).toEqual(before);
  expect(reader).toHaveBeenCalledWith(source.manifest.id, expected);
  expect(preview).toMatchObject({
    operation: "replay",
    execute: false,
    accountErasures: 1,
    seedActors: 1,
    seedTextRows: 1,
  });
  const executed = await runOwnerRetentionCommand(owner(), { ...command, execute: true }, reader);
  expect(executed).toEqual({ ...preview, execute: true });
  const [request] = await store.db
    .select()
    .from(s.privacyRequests)
    .where(eq(s.privacyRequests.id, caseId));
  expect(request).toMatchObject({
    id: caseId,
    decidedBy: admin,
    status: "completed",
  });
  expect(request.decisionReason).not.toContain("purpose-based inventory");
  await expect(runOwnerRetentionCommand(store.db, command, reader)).rejects.toThrow(
    "offline database owner",
  );
});

it("refuses missing or mismatched private decision rows in either replay mode", async () => {
  const subject = "runner-ledger-corruption",
    caseId = await account(subject, false);
  const source = make([erase(subject, caseId)]);
  const expected = {
    schemaVersion: 1 as const,
    objectVersion: "version-corrupt",
    manifestDigest: source.digest,
  };
  await owner()
    .insert(s.retentionSets)
    .values({
      id: source.manifest.id,
      schemaVersion: 1,
      objectVersion: expected.objectVersion,
      manifestDigest: source.digest,
      canonical: source.canonical,
      issuedAt: new Date(date),
      registeredBy: admin,
    });
  const reader = vi.fn(async () => ({
    ...source,
    objectVersion: expected.objectVersion,
  }));
  const before = await publicRowCounts();
  for (const execute of [false, true])
    await expect(
      runOwnerRetentionCommand(
        owner(),
        {
          operation: "replay",
          manifestId: source.manifest.id,
          operatorId: admin,
          expected,
          execute,
        },
        reader,
      ),
    ).rejects.toThrow("ledger decision mismatch");
  const decision = source.manifest.decisions[0];
  await owner()
    .insert(s.retentionDecisions)
    .values({
      id: decision.id,
      setId: source.manifest.id,
      subjectKind: decision.subject.kind,
      subjectId: decision.subject.id,
      kind: decision.kind,
      dueAt: new Date(date),
      decision: {
        ...decision,
        reason: "Different from the immutable approved manifest",
      },
    });
  for (const execute of [false, true])
    await expect(
      runOwnerRetentionCommand(
        owner(),
        {
          operation: "replay",
          manifestId: source.manifest.id,
          operatorId: admin,
          expected,
          execute,
        },
        reader,
      ),
    ).rejects.toThrow("ledger decision mismatch");
  expect(reader).not.toHaveBeenCalled();
  expect(await publicRowCounts()).toEqual(before);
});

it("a newer retain decision fences stale account-erasure replay in both modes", async () => {
  const subject = "runner-stale-erasure",
    caseId = await account(subject, false);
  const source = make([erase(subject, caseId)]);
  const expected = {
    schemaVersion: 1 as const,
    objectVersion: "version-stale",
    manifestDigest: source.digest,
  };
  const reader = async () => ({
    ...source,
    objectVersion: expected.objectVersion,
  });
  const command = {
    operation: "replay" as const,
    manifestId: source.manifest.id,
    operatorId: admin,
    expected,
    execute: false,
  };
  await runOwnerRetentionCommand(owner(), command, reader);
  const retained = createRetentionManifest({
    schemaVersion: 1,
    id: randomUUID(),
    issuedAt: "2021-01-01T00:00:00Z",
    decisions: [
      {
        id: randomUUID(),
        kind: "retain",
        subject: { kind: "account", id: subject },
        supersedes: source.manifest.decisions[0].id,
        categories: ["legal_evidence"],
        reason: "A newer owner necessity decision retains this evidence",
        approved: true,
        approvedBy: admin,
        approvedAt: "2021-01-01T00:00:00Z",
        reviewAt: "2099-01-01T00:00:00Z",
      },
    ],
  });
  await registerRetentionSnapshot(owner(), retained.canonical, "version-retain-newer", admin);
  const before = await publicRowCounts();
  for (const execute of [false, true])
    await expect(
      runOwnerRetentionCommand(owner(), { ...command, execute }, reader),
    ).rejects.toThrow("superseded");
  expect(await publicRowCounts()).toEqual(before);
});
