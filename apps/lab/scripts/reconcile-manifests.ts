import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";

import { database } from "../src/db/client.server.ts";
import type { Database } from "../src/db/client.server.ts";
import { retentionSets } from "../src/db/retention-schema.ts";
import {
  registerRetentionSnapshotInTransaction,
  retentionTransaction,
} from "../src/modules/privacy/application/services/retention-ledger.server.ts";
import {
  retentionBinding,
  retentionDigest,
  retentionObjectVersion,
  retentionUuid,
} from "../src/modules/privacy/core/models/retention.ts";
import { parseRetentionManifest } from "../src/modules/privacy/infrastructure/adapters/retention-manifest.server.ts";
import { readAwsMetadata, verifySeedRehearsalTarget } from "./seeds-restore-rehearsal.ts";

const snapshot = retentionBinding.extend({ id: retentionUuid });
const inventory = z.strictObject({
  source: z.array(snapshot.extend({ sha256: retentionDigest })).min(1),
  copies: z.array(
    z.strictObject({
      key: z.string(),
      sourceVersion: retentionObjectVersion,
      destinationVersion: retentionObjectVersion,
      sha256: retentionDigest,
    }),
  ),
});

export function reconcile(
  input: unknown,
  read: (id: string) => { bytes: Buffer; version: string },
) {
  const { source, copies } = inventory.parse(input);
  const receipts = new Map(copies.map((row) => [row.key, row]));
  const ids = new Set(source.map((row) => row.id));
  if (ids.size !== source.length || receipts.size !== copies.length || receipts.size !== ids.size)
    throw new Error("Incomplete or ambiguous inventory");
  return source.map((row) => {
    const receipt = receipts.get(`manifests/${row.id}.json`);
    if (!receipt || receipt.sourceVersion !== row.objectVersion || receipt.sha256 !== row.sha256)
      throw new Error("Unbound copy receipt");
    const { bytes, version } = read(row.id);
    if (version !== receipt.destinationVersion) throw new Error("Unbound destination version");
    if (createHash("sha256").update(bytes).digest("hex") !== row.sha256)
      throw new Error("Copy bytes differ");
    const parsed = parseRetentionManifest(bytes, row.manifestDigest);
    if (parsed.manifest.id !== row.id) throw new Error("Wrong manifest");
    return { ...row, canonical: parsed.canonical, destinationVersion: receipt.destinationVersion };
  });
}

type Copies = ReturnType<typeof reconcile>;

export function verifyLedger(rows: unknown, copies: Copies, recovery: boolean) {
  const existing = z.array(snapshot.extend({ canonical: z.string() }).strip()).parse(rows);
  const remaining = new Map(copies.map((row) => [row.id, row]));
  for (const row of existing) {
    const copy = remaining.get(row.id);
    if (
      !copy ||
      copy.objectVersion !== row.objectVersion ||
      copy.manifestDigest !== row.manifestDigest ||
      copy.canonical !== row.canonical
    )
      throw new Error("Ledger differs from frozen inventory");
    remaining.delete(row.id);
  }
  if (!recovery && remaining.size) throw new Error("Missing ledger snapshots");
  return [...remaining.values()];
}

export async function recoverMissing(db: Database, operator: string, copies: Copies) {
  return retentionTransaction(db, operator, async (tx) => {
    const missing = verifyLedger(await tx.select().from(retentionSets), copies, true);
    for (const copy of missing)
      await registerRetentionSnapshotInTransaction(
        tx,
        copy.canonical,
        copy.objectVersion,
        operator,
      );
    verifyLedger(await tx.select().from(retentionSets), copies, false);
    return missing.length;
  });
}

export async function reconcileFiles(
  args: string[],
  read = (file: string) => readFileSync(file),
  open = database,
) {
  const [folder, count, mode, ...extra] = args;
  if (
    !folder ||
    !/^[1-9]\d*$/.test(count ?? "") ||
    extra.length ||
    (mode !== undefined && mode !== "--recover-drill")
  )
    throw new Error("Expected a directory and positive frozen source count");
  const json = (file: string): unknown => JSON.parse(read(join(folder, file)).toString("utf8"));
  const copies = reconcile(json("inventory.json"), (id) => ({
    bytes: read(join(folder, `${id}.json`)),
    version: z.object({ VersionId: retentionObjectVersion }).parse(json(`${id}.receipt.json`))
      .VersionId,
  }));
  if (copies.length !== Number(count)) throw new Error("Frozen source count differs");
  if (mode) {
    await verifySeedRehearsalTarget(process.env, readAwsMetadata);
    const { db, client } = open();
    try {
      await recoverMissing(db, process.env.RESTORE_OPERATOR_ID ?? "", copies);
    } finally {
      await client.end();
    }
  } else verifyLedger(json("ledger.json"), copies, false);
  return copies.length;
}

if (import.meta.main) {
  try {
    const count = await reconcileFiles(process.argv.slice(2));
    console.info(`Verified ${count} manifest copies`);
  } catch {
    console.error("Manifest reconciliation failed. Keep the copy isolated.");
    process.exitCode = 1;
  }
}
