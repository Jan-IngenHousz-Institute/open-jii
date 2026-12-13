import { eq, getTableName, sql } from "drizzle-orm";

import type { Transaction } from "../../../../common/transaction.server.ts";
import type { Database } from "../../../../db/client.server.ts";
import { replaceText } from "../../core/rules/privacy-text.server.ts";
import { authoredSeedTables, seedPrivacyRegistry } from "./seeds-privacy-registry.server.ts";

export { authoredSeedTables } from "./seeds-privacy-registry.server.ts";

export async function personalSeedActions(
  db: Database | Transaction,
  userId: string,
  maxRecords?: number,
) {
  const actions = [];
  let count = 0;
  for (const table of authoredSeedTables) {
    const query = db
      .select({
        id: table.id,
        organizationId: table.organizationId,
        collectionId: table.collectionId,
        createdAt: table.createdAt,
        kind: "kind" in table ? table.kind : sql<string | null>`null`,
      })
      .from(table)
      .where(eq(table.actorId, userId));
    const records = await (maxRecords === undefined ? query : query.limit(maxRecords - count + 1));
    count += records.length;
    if (maxRecords !== undefined && count > maxRecords)
      throw new Error(
        "Your data exceeds the download limit. Ask for a reviewed copy through /legal/privacy.",
      );
    actions.push({ table: getTableName(table), records });
  }
  return {
    actions,
    reviewedAccess:
      "Only your actions and structural references are included. Seed details, free text and other people's work require the reviewed access route in /legal/privacy.",
  };
}
// Offline owner only, invoked after the tombstone exists and before the case's
// user_id changes. Runtime cannot insert the one-use authorization or UPDATE it.
export async function redactSeedActors(
  tx: Transaction,
  userId: string,
  caseId: string,
  tombstone: string,
) {
  let count = 0;
  for (const table of authoredSeedTables) {
    const records = await tx
      .select({
        id: table.id,
        organizationId: table.organizationId,
        collectionId: table.collectionId,
      })
      .from(table)
      .where(eq(table.actorId, userId));
    for (const row of records) {
      await tx.execute(
        sql`insert into privacy_owner.seed_history_redactions (table_name, row_id, organization_id, collection_id, case_id, actor_id) values (${getTableName(table)}, ${row.id}, ${row.organizationId}, ${row.collectionId}, ${caseId}, ${tombstone})`,
      );
      await tx.update(table).set({ actorId: tombstone }).where(eq(table.id, row.id));
      count++;
    }
  }
  return count;
}

interface SeedTextPlan {
  table: string;
  beforeImage: string;
  changes: Record<string, string | string[]>;
}
function references(value: unknown, expressions: RegExp[]): boolean {
  if (typeof value === "string") return expressions.some((pattern) => pattern.test(value));
  if (Array.isArray(value)) return value.some((entry) => references(entry, expressions));
  if (value && typeof value === "object")
    return Object.entries(value).some(
      ([key, entry]) => references(key, expressions) || references(entry, expressions),
    );
  return false;
}
// All rows are inspected, including work authored by someone else. Raw images
// retain exact database numeric/timestamp precision; only text patches use JSON.
export async function planSeedTextRedactions(
  db: Database | Transaction,
  aliases: string[],
  tombstone: string,
  protectedAliases: string[] = aliases,
): Promise<SeedTextPlan[]> {
  const expressions = [...new Set(protectedAliases)].filter(Boolean).map((alias) => {
    const escaped = alias.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp(`(?<![\\p{L}\\p{N}_])${escaped}(?![\\p{L}\\p{N}_])`, "iu");
  });
  const plan: SeedTextPlan[] = [];
  for (const registration of seedPrivacyRegistry) {
    const rows = await db.execute<{ image: string }>(
      sql`select to_jsonb(t)::text as image from public.${sql.identifier(registration.name)} t`,
    );
    for (const { image } of rows) {
      const row = JSON.parse(image) as Record<string, unknown>;
      const changes: SeedTextPlan["changes"] = {};
      for (const [column, policy] of Object.entries(registration.fields)) {
        const value = row[column];
        if (policy === "protected" && references(value, expressions))
          throw new Error(
            "Seed protected identifiers or JSON reference the subject; manual review required",
          );
        if (policy === "text" && typeof value === "string") {
          const next = replaceText(value, aliases, tombstone, false);
          if (next !== value) changes[column] = next;
        }
        if (policy === "text-array" && Array.isArray(value)) {
          const next = value.map((entry: string) => replaceText(entry, aliases, tombstone, false));
          if (next.some((entry, index) => entry !== value[index])) changes[column] = next;
        }
      }
      if (Object.keys(changes).length)
        plan.push({ table: registration.name, beforeImage: image, changes });
    }
  }
  return plan;
}
// Compatibility review entrypoint: redaction-capable descriptive text is safe;
// protected identifiers/JSON still need a separate reviewed resolution.
export async function assertSeedPrivacyReview(db: Database | Transaction, aliases: string[]) {
  await planSeedTextRedactions(db, aliases, "erased:review");
}
export async function redactSeedText(tx: Transaction, caseId: string, plan: SeedTextPlan[]) {
  return applySeedText(tx, { caseId, decisionId: null }, plan);
}
// Owner person decisions use their own authority; no account case is fabricated.
export async function redactSeedTextForPersonDecision(
  tx: Transaction,
  decisionId: string,
  plan: SeedTextPlan[],
) {
  return applySeedText(tx, { caseId: null, decisionId }, plan);
}
async function applySeedText(
  tx: Transaction,
  authority: { caseId: string; decisionId: null } | { caseId: null; decisionId: string },
  plan: SeedTextPlan[],
) {
  try {
    for (const { table, beforeImage, changes } of plan) {
      const patch = JSON.stringify(changes);
      await tx.execute(sql`insert into privacy_owner.seed_text_redactions (table_name,row_id,organization_id,collection_id,case_id,decision_id,before_row,after_row)
    select ${table}, (r->>'id')::uuid, r->>'organization_id', coalesce(r->>'collection_id',r->>'id')::uuid, ${authority.caseId}::uuid, ${authority.decisionId}::uuid, r, r || ${patch}::jsonb from (select ${beforeImage}::jsonb as r) image`);
      const updated = await tx.execute(sql`update public.${sql.identifier(table)} t set ${sql.join(
        Object.keys(changes).map(
          (column) => sql`${sql.identifier(column)} = r.${sql.identifier(column)}`,
        ),
        sql`, `,
      )}
    from jsonb_populate_record(null::public.${sql.identifier(table)}, ${patch}::jsonb) r
    where to_jsonb(t) = ${beforeImage}::jsonb returning t.id`);
      if (updated.length !== 1)
        throw new Error("Seed text changed after privacy review; retry the complete erasure");
    }
  } catch {
    // Driver errors include query parameters, including private before-images.
    throw new Error(
      "Seed text redaction failed; review the approved case and retry the complete erasure",
    );
  }
}
