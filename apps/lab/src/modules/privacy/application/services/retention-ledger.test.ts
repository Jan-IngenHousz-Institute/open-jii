import { drizzle } from "drizzle-orm/postgres-js";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";

import * as s from "../../../../db/schema.ts";
import { testDatabase } from "../../../../testing/database.ts";
import { retentionCategories } from "../../core/models/retention.ts";
import { createRetentionManifest } from "../../infrastructure/adapters/retention-manifest.server.ts";
import { previewRetentionSnapshot, registerRetentionSnapshot } from "./retention-ledger.server.ts";

let store: Awaited<ReturnType<typeof testDatabase>>;
const admin = "retention-admin";
const personId = randomUUID();
const owner = () => drizzle(store.inspect, { schema: s });
function manifest(kind = "retain", supersedes?: string) {
  const issuedAt = new Date(Date.now() - 1000).toISOString();
  return createRetentionManifest({
    schemaVersion: 1,
    id: randomUUID(),
    issuedAt,
    decisions: [
      {
        id: randomUUID(),
        kind,
        subject: { kind: "person", id: personId },
        categories: [...retentionCategories],
        reason: "Owner reviewed necessity and the complete inventory",
        approved: true,
        approvedBy: admin,
        approvedAt: issuedAt,
        ...(kind === "retain" ? { reviewAt: "2020-01-01T00:00:00Z" } : { notBefore: issuedAt }),
        ...(supersedes ? { supersedes } : {}),
      },
    ].map((d) => ({
      ...d,
      ...(kind === "retain" ? { reviewAt: "2027-01-01T00:00:00Z" } : {}),
    })),
  });
}
beforeAll(async () => {
  store = await testDatabase(5, true);
  await owner().insert(s.user).values({
    id: admin,
    name: "Operator",
    email: "retention@example.invalid",
    role: "admin",
    accessStatus: "approved",
  });
  await owner().insert(s.people).values({
    id: personId,
    name: "Private subject",
    email: "subject@example.invalid",
  });
});
afterAll(async () => {
  await store?.dispose();
});
it("snapshot registration is private, idempotent, metadata-bound and does not mutate subjects", async () => {
  const source = manifest("redact_person");
  const first = await registerRetentionSnapshot(owner(), source.canonical, "version-1", admin);
  expect(await registerRetentionSnapshot(owner(), source.canonical, "version-1", admin)).toEqual(
    first,
  );
  expect((await store.inspect`select name from people where id=${personId}`)[0].name).toBe(
    "Private subject",
  );
  expect(await store.inspect`select * from privacy_owner.retention_outcomes`).toHaveLength(0);
  await expect(store.client`select * from privacy_owner.retention_sets`).rejects.toThrow();
  await expect(store.client`select * from privacy_owner.retention_decisions`).rejects.toThrow();
  await expect(
    registerRetentionSnapshot(owner(), source.canonical, "version-2", admin),
  ).resolves.toEqual(first);
  await expect(
    registerRetentionSnapshot(
      owner(),
      createRetentionManifest({
        ...source.manifest,
        decisions: source.manifest.decisions.map((d) => ({
          ...d,
          reason: "Different reviewed decision contents",
        })),
      }).canonical,
      "version-1",
      admin,
    ),
  ).rejects.toThrow("snapshot");
  await expect(
    previewRetentionSnapshot(
      owner(),
      first.decisionSetId,
      {
        schemaVersion: 1,
        objectVersion: first.objectVersion,
        manifestDigest: "0".repeat(64),
      },
      admin,
    ),
  ).rejects.toThrow("binding");
  expect(await store.inspect`select * from privacy_owner.retention_outcomes`).toHaveLength(0);
  await expect(
    store.inspect`update privacy_owner.retention_sets set object_version='other' where id=${source.manifest.id}`,
  ).rejects.toThrow("immutable");
});
it("conflicts fail closed and explicit retain supersession fences an old erasure", async () => {
  const first = (
    await store.inspect`select canonical from privacy_owner.retention_sets limit 1`
  )[0];
  const old = createRetentionManifest(JSON.parse(first.canonical));
  const conflicting = manifest();
  await expect(
    registerRetentionSnapshot(owner(), conflicting.canonical, "version-3", admin),
  ).rejects.toThrow("supersedes");
  const newer = manifest("retain", old.manifest.decisions[0].id);
  await registerRetentionSnapshot(owner(), newer.canonical, "version-4", admin);
  await expect(
    previewRetentionSnapshot(
      owner(),
      old.manifest.id,
      {
        schemaVersion: 1,
        objectVersion: "version-1",
        manifestDigest: old.digest,
      },
      admin,
    ),
  ).rejects.toThrow("superseded");
  const current = await previewRetentionSnapshot(
    owner(),
    newer.manifest.id,
    {
      schemaVersion: 1,
      objectVersion: "version-4",
      manifestDigest: newer.digest,
    },
    admin,
  );
  expect(current.retained).toBe(1);
  expect(await store.inspect`select * from privacy_owner.retention_outcomes`).toHaveLength(0);
});
it("rechecks owner and current administrator before ledger writes", async () => {
  const source = manifest();
  await expect(
    registerRetentionSnapshot(store.db, source.canonical, "version-5", admin),
  ).rejects.toThrow("owner");
  await owner().update(s.user).set({ banned: true });
  await expect(
    registerRetentionSnapshot(owner(), source.canonical, "version-5", admin),
  ).rejects.toThrow("administrator");
});

it("runtime reads only aggregate due counts and maintenance never treats review as deletion", async () => {
  const summary = await store.client`select * from retention_due_summary`;
  expect(Object.keys(summary[0]).sort()).toEqual(["deletions", "overflow", "reviews"]);
  expect(await store.inspect`select * from privacy_owner.retention_outcomes`).toHaveLength(0);
  expect((await store.inspect`select name from people where id=${personId}`)[0].name).toBe(
    "Private subject",
  );
});
