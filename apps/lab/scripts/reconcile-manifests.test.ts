import { createHash, randomUUID } from "node:crypto";
import { expect, it } from "vitest";

import { people, user } from "../src/db/schema.ts";
import { runOwnerRetentionCommand } from "../src/modules/privacy/application/services/privacy-owner.server.ts";
import { createRetentionManifest } from "../src/modules/privacy/infrastructure/adapters/retention-manifest.server.ts";
import { testDatabase } from "../src/testing/database.ts";
import { reconcile, recoverMissing, verifyLedger } from "./reconcile-manifests.ts";

const id = randomUUID();
const personId = randomUUID();
const operatorId = "copy-admin";
const issuedAt = "2020-01-01T00:00:00Z";
const manifest = createRetentionManifest({
  id,
  schemaVersion: 1,
  issuedAt,
  decisions: [
    {
      id: randomUUID(),
      kind: "retain",
      subject: { kind: "person", id: personId },
      categories: ["contacts"],
      reason: "Unresolved obligation",
      approved: true,
      approvedBy: operatorId,
      approvedAt: issuedAt,
      reviewAt: "2021-01-01T00:00:00Z",
    },
  ],
});
const bytes = Buffer.from(manifest.canonical);
const sha256 = createHash("sha256").update(bytes).digest("hex");
const expected = {
  schemaVersion: 1 as const,
  objectVersion: "original",
  manifestDigest: manifest.digest,
};
const source = [{ id, ...expected, sha256 }];
const receipt = {
  key: `manifests/${id}.json`,
  sourceVersion: "original",
  destinationVersion: "copy",
  sha256,
};
const read = () => ({ bytes, version: "copy" });
const inventory = { source, copies: [receipt] };

it("requires a bijection, raw bytes and matching frozen ledger bindings", () => {
  const copies = reconcile(inventory, read);
  expect(copies[0].destinationVersion).toBe("copy");
  for (const bad of [
    [],
    [receipt, receipt],
    [{ ...receipt, key: "wrong" }],
    [{ ...receipt, sourceVersion: "changed" }],
    [{ ...receipt, destinationVersion: "null" }],
    [{ ...receipt, destinationVersion: "other" }],
    [{ ...receipt, sha256: "0".repeat(64) }],
  ])
    expect(() => reconcile({ source, copies: bad }, read)).toThrow();
  expect(() =>
    reconcile(inventory, () => ({
      version: "copy",
      bytes: Buffer.concat([bytes, Buffer.from("\n")]),
    })),
  ).toThrow();
  expect(() => verifyLedger([], copies, false)).toThrow();
  expect(() => verifyLedger([{ ...copies[0], objectVersion: "copy" }], copies, false)).toThrow();
  expect(verifyLedger(copies, copies, false)).toEqual([]);
});

it("restores only missing snapshots once and keeps retention and replay on the original version", async () => {
  const store = await testDatabase();
  try {
    await store.db.insert(people).values({ id: personId, name: "Retained contact" });
    await store.db.insert(user).values({
      id: operatorId,
      name: "Copy operator",
      email: "user@example.test",
      accessStatus: "approved",
      role: "admin",
    });
    const copies = reconcile(inventory, read);
    await expect(recoverMissing(store.db, "unknown-admin", copies)).rejects.toThrow(
      "administrator",
    );
    expect(await recoverMissing(store.db, operatorId, copies)).toBe(1);
    expect(await recoverMissing(store.db, operatorId, copies)).toBe(0);
    const refuse = async () => {
      throw new Error("Unexpected object lookup");
    };
    for (const command of [
      { operation: "retention", decisionSetId: id },
      { operation: "replay", manifestId: id, expected },
    ] as const) {
      const result = await runOwnerRetentionCommand(
        store.db,
        { ...command, operatorId, execute: false },
        refuse,
      );
      expect(result).toMatchObject({ ...expected, retained: 1 });
    }
    const execution = await runOwnerRetentionCommand(
      store.db,
      { operation: "replay", manifestId: id, expected, operatorId, execute: true },
      refuse,
    );
    expect(execution).toMatchObject({ ...expected, retained: 1, execute: true });
    await expect(
      runOwnerRetentionCommand(
        store.db,
        {
          operation: "replay",
          manifestId: id,
          expected: { ...expected, objectVersion: "copy" },
          operatorId,
          execute: true,
        },
        refuse,
      ),
    ).rejects.toThrow("binding");
  } finally {
    await store.dispose();
  }
});
