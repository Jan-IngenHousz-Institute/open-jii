import { createHash, randomUUID } from "node:crypto";
import { expect, it, vi } from "vitest";

import { people, user } from "../src/db/schema.ts";
import { runOwnerRetentionCommand } from "../src/modules/privacy/application/services/privacy-owner.server.ts";
import * as ledger from "../src/modules/privacy/application/services/retention-ledger.server.ts";
import { createRetentionManifest } from "../src/modules/privacy/infrastructure/adapters/retention-manifest.server.ts";
import { testDatabase } from "../src/testing/database.ts";
import { reconcile, reconcileFiles, recoverMissing, verifyLedger } from "./reconcile-manifests.ts";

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

it("rejects missing or empty inventories and requires a separate source count", async () => {
  for (const invalid of [undefined, {}, { source: [], copies: [] }])
    expect(() => reconcile(invalid, read)).toThrow();
  for (const args of [["dir"], ["dir", "0"], ["dir", "2"]])
    await expect(reconcileFiles(args, fixture)).rejects.toThrow();
  await expect(
    reconcileFiles(["dir", "1"], () => {
      throw new Error("missing inventory");
    }),
  ).rejects.toThrow("missing inventory");
  await expect(reconcileFiles(["dir", "1"], fixture)).resolves.toBe(1);
});

function fixture(file: string) {
  if (file.endsWith("inventory.json")) return Buffer.from(JSON.stringify(inventory));
  if (file.endsWith(".receipt.json")) return Buffer.from(JSON.stringify({ VersionId: "copy" }));
  if (file.endsWith("ledger.json")) return Buffer.from(JSON.stringify(reconcile(inventory, read)));
  return bytes;
}

it("checks the recovery target before opening a database", async () => {
  const open = vi.fn(() => {
    throw new Error("opened a database");
  });
  vi.stubEnv("RESTORE_DRILL_RUN", "");
  try {
    await expect(reconcileFiles(["dir", "1", "--recover-drill"], fixture, open)).rejects.toThrow(
      "isolated drill",
    );
    expect(open).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllEnvs();
  }
});

it("matches two independent rows by identity and rejects a different manifest id or digest", () => {
  const secondId = randomUUID();
  const second = createRetentionManifest({ ...manifest.manifest, id: secondId });
  const row = { ...source[0], id: secondId, sha256: second.digest, manifestDigest: second.digest };
  const entry = { ...receipt, key: `manifests/${secondId}.json`, sha256: second.digest };
  const copies = reconcile({ source: [...source, row], copies: [entry, receipt] }, (key) =>
    key === id ? read() : { bytes: Buffer.from(second.canonical), version: "copy" },
  );
  expect(verifyLedger([...copies].reverse(), copies, false)).toEqual([]);
  expect(() =>
    reconcile(
      { source: [{ ...source[0], id: secondId }], copies: [{ ...receipt, key: entry.key }] },
      read,
    ),
  ).toThrow("Wrong manifest");
  expect(() =>
    reconcile({ ...inventory, source: [{ ...source[0], manifestDigest: second.digest }] }, read),
  ).toThrow("digest mismatch");
  for (const change of [{ canonical: "other" }, { manifestDigest: second.digest }])
    expect(() => verifyLedger([{ ...copies[0], ...change }, copies[1]], copies, false)).toThrow(
      "Ledger differs",
    );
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
    const dropped = vi
      .spyOn(ledger, "registerRetentionSnapshotInTransaction")
      .mockResolvedValueOnce({ decisionSetId: id, ...expected });
    try {
      await expect(recoverMissing(store.db, operatorId, copies)).rejects.toThrow(
        "Missing ledger snapshots",
      );
    } finally {
      dropped.mockRestore();
    }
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
