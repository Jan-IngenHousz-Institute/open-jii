import { and, eq, inArray, sql } from "drizzle-orm";
// Offline owner only. Runtime sees only the bounded aggregate view.
import { isDeepStrictEqual } from "node:util";

import type { Transaction } from "../../../../common/transaction.server.ts";
import type { Database } from "../../../../db/client.server.ts";
import * as s from "../../../../db/schema.ts";
import {
  retentionBinding,
  retentionObjectVersion,
  retentionOperator,
  retentionUuid,
} from "../../core/models/retention.ts";
import type { RetentionBinding } from "../../core/models/retention.ts";
import { parseRetentionManifest } from "../../infrastructure/adapters/retention-manifest.server.ts";
import {
  assertPrivacyAdministrator,
  boundedPrivacyTransaction,
} from "./privacy-administrator.server.ts";

export async function assertRetentionOperator(tx: Transaction, operatorId: string) {
  retentionOperator.parse(operatorId);
  const identity = await tx.execute<{ owner: boolean }>(
    sql`select current_user = pg_get_userbyid(relowner) as owner from pg_class where oid='public.events'::regclass`,
  );
  if (!identity[0]?.owner) throw new Error("Retention requires the offline database owner");
  await assertPrivacyAdministrator(tx, operatorId);
}
export function retentionTransaction<T>(
  db: Database,
  operatorId: string,
  work: (tx: Transaction) => Promise<T>,
) {
  return boundedPrivacyTransaction(db, async (tx) => {
    await assertRetentionOperator(tx, operatorId);
    return work(tx);
  });
}
export async function loadRetentionSnapshot(
  tx: Transaction,
  id: string,
  expected: RetentionBinding,
  operatorId: string,
) {
  retentionUuid.parse(id);
  retentionBinding.parse(expected);
  const [snapshot] = await tx.select().from(s.retentionSets).where(eq(s.retentionSets.id, id));
  if (
    !snapshot ||
    snapshot.schemaVersion !== expected.schemaVersion ||
    snapshot.objectVersion !== expected.objectVersion ||
    snapshot.manifestDigest !== expected.manifestDigest
  )
    throw new Error("Retention snapshot binding mismatch");
  const parsed = parseRetentionManifest(Buffer.from(snapshot.canonical), expected.manifestDigest);
  if (parsed.manifest.id !== id) throw new Error("Retention snapshot identity mismatch");
  const ledger = await tx
    .select()
    .from(s.retentionDecisions)
    .where(eq(s.retentionDecisions.setId, id))
    .limit(26);
  if (ledger.length !== parsed.manifest.decisions.length)
    throw new Error("Retention ledger decision mismatch");
  const byId = new Map(ledger.map((row) => [row.id, row]));
  const successors = await tx
    .select({ supersedes: s.retentionDecisions.supersedes })
    .from(s.retentionDecisions)
    .where(
      inArray(
        s.retentionDecisions.supersedes,
        parsed.manifest.decisions.map((decision) => decision.id),
      ),
    )
    .limit(26);
  const superseded = new Set(successors.map((row) => row.supersedes));
  for (const decision of parsed.manifest.decisions) {
    const stored = byId.get(decision.id);
    if (
      !stored ||
      stored.setId !== id ||
      stored.kind !== decision.kind ||
      stored.subjectKind !== decision.subject.kind ||
      stored.subjectId !== decision.subject.id ||
      (stored.supersedes ?? undefined) !== decision.supersedes ||
      stored.dueAt.getTime() !==
        Date.parse(decision.kind === "retain" ? decision.reviewAt : decision.notBefore) ||
      !isDeepStrictEqual(stored.decision, decision)
    )
      throw new Error("Retention ledger decision mismatch");
    if (decision.subject.kind === "account" && decision.subject.id === operatorId)
      throw new Error("An independent administrator is required");
    if (superseded.has(decision.id)) throw new Error("Retention decision was superseded");
  }
  return parsed;
}
export async function registerRetentionSnapshot(
  db: Database,
  canonical: string,
  objectVersion: string,
  operatorId: string,
) {
  return retentionTransaction(db, operatorId, (tx) =>
    registerRetentionSnapshotInTransaction(tx, canonical, objectVersion, operatorId),
  );
}
export async function registerRetentionSnapshotInTransaction(
  tx: Transaction,
  canonical: string,
  objectVersion: string,
  operatorId: string,
) {
  await tx.execute(sql`select pg_advisory_xact_lock(742013)`);
  await assertRetentionOperator(tx, operatorId);
  retentionObjectVersion.parse(objectVersion);
  const parsed = parseRetentionManifest(Buffer.from(canonical));
  const expected = {
    schemaVersion: 1 as const,
    objectVersion,
    manifestDigest: parsed.digest,
  };
  const [existing] = await tx
    .select()
    .from(s.retentionSets)
    .where(eq(s.retentionSets.id, parsed.manifest.id));
  if (
    parsed.manifest.decisions.some(
      (d) => d.subject.kind === "account" && d.subject.id === operatorId,
    )
  )
    throw new Error("An independent administrator is required");
  if (existing) {
    if (existing.manifestDigest !== parsed.digest || existing.canonical !== parsed.canonical)
      throw new Error("Immutable retention snapshot already differs");
    // Re-uploading identical content cannot replace the first bound S3 version.
    return {
      decisionSetId: parsed.manifest.id,
      schemaVersion: 1 as const,
      objectVersion: existing.objectVersion,
      manifestDigest: existing.manifestDigest,
    };
  }
  if (Date.parse(parsed.manifest.issuedAt) > Date.now())
    throw new Error("Future retention manifest refused");
  for (const decision of parsed.manifest.decisions) {
    if (decision.subject.kind === "account" && decision.subject.id === operatorId)
      throw new Error("An independent administrator is required");
    const previous = await tx
      .select({
        id: s.retentionDecisions.id,
        decision: s.retentionDecisions.decision,
      })
      .from(s.retentionDecisions)
      .where(
        and(
          eq(s.retentionDecisions.subjectKind, decision.subject.kind),
          eq(s.retentionDecisions.subjectId, decision.subject.id),
          sql`not exists(select 1 from privacy_owner.retention_decisions n where n.supersedes=${s.retentionDecisions.id})`,
        ),
      )
      .limit(2);
    if (previous.length > 1 || previous[0]?.id !== decision.supersedes)
      throw new Error("Conflicting subject decision requires explicit supersedes");
    if (
      previous[0] &&
      Date.parse(decision.approvedAt) < Date.parse(previous[0].decision.approvedAt)
    )
      throw new Error("An older approval cannot supersede a newer decision");
  }
  await tx.insert(s.retentionSets).values({
    id: parsed.manifest.id,
    ...expected,
    canonical: parsed.canonical,
    issuedAt: new Date(parsed.manifest.issuedAt),
    registeredBy: operatorId,
  });
  await tx.insert(s.retentionDecisions).values(
    parsed.manifest.decisions.map((decision) => ({
      id: decision.id,
      setId: parsed.manifest.id,
      subjectKind: decision.subject.kind,
      subjectId: decision.subject.id,
      kind: decision.kind,
      dueAt: new Date(decision.kind === "retain" ? decision.reviewAt : decision.notBefore),
      supersedes: decision.supersedes,
      decision,
    })),
  );
  return { decisionSetId: parsed.manifest.id, ...expected };
}

export function previewRetentionSnapshot(
  db: Database,
  id: string,
  expected: RetentionBinding,
  operatorId: string,
) {
  return retentionTransaction(db, operatorId, async (tx) => {
    const parsed = await loadRetentionSnapshot(tx, id, expected, operatorId);
    return {
      decisionSetId: id,
      ...expected,
      decisions: parsed.manifest.decisions.length,
      retained: parsed.manifest.decisions.filter((d) => d.kind === "retain").length,
    };
  });
}

export async function loadPersonRedactionDecision(
  tx: Transaction,
  decisionId: string,
  operatorId: string,
) {
  retentionUuid.parse(decisionId);
  const [row] = await tx
    .select({
      setId: s.retentionDecisions.setId,
      schemaVersion: s.retentionSets.schemaVersion,
      objectVersion: s.retentionSets.objectVersion,
      manifestDigest: s.retentionSets.manifestDigest,
    })
    .from(s.retentionDecisions)
    .innerJoin(s.retentionSets, eq(s.retentionSets.id, s.retentionDecisions.setId))
    .where(eq(s.retentionDecisions.id, decisionId));
  if (!row) throw new Error("Approved person decision was not found");
  const binding = retentionBinding.parse({
    schemaVersion: row.schemaVersion,
    objectVersion: row.objectVersion,
    manifestDigest: row.manifestDigest,
  });
  const snapshot = await loadRetentionSnapshot(tx, row.setId, binding, operatorId);
  const decision = snapshot.manifest.decisions.find((item) => item.id === decisionId);
  if (!decision || decision.kind !== "redact_person")
    throw new Error("Approved person redaction decision is required");
  if (Date.parse(decision.notBefore) > Date.now())
    throw new Error("Person redaction decision is not yet due");
  return decision;
}
