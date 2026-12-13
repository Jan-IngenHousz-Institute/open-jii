// Offline owner only. No synthetic account or account erasure case is created.
import { eq, getTableName, is, sql } from "drizzle-orm";
import { getTableConfig, PgTable } from "drizzle-orm/pg-core";
import { z } from "zod";

import type { Transaction } from "../../../../../common/transaction.server.ts";
import * as s from "../../../../../db/schema.ts";
import { emptyRetentionCounts, retentionCounts } from "../../../core/models/retention-result.ts";
import { replaceText } from "../../../core/rules/privacy-text.server.ts";
import {
  planSeedTextRedactions,
  redactSeedTextForPersonDecision,
} from "../../../infrastructure/repositories/seeds-privacy.repository.server.ts";
import {
  assertRetentionOperator,
  loadPersonRedactionDecision,
} from "../../services/retention-ledger.server.ts";
import { nonAccountPerson } from "../export-non-account-person/export-non-account-person.server.ts";

// All other fields are protected. A matching identity in an unregistered field
// refuses the operation for manual review rather than silently retaining it or
// rewriting scientific identifiers, credentials or another approval record.
const descriptive: Record<string, readonly string[]> = {
  assets: ["notes", "supplier"],
  requests: ["notes"],
  allocations: ["purpose", "notes"],
  projects: ["name", "notes"],
  locations: ["name", "address"],
  errors: ["message", "resolution"],
  unregistered_devices: ["sample_name"],
  kit_rules: ["reason"],
  proposals: [
    "title",
    "aim",
    "experiment_url",
    "other_measurement",
    "text",
    "decision_reason",
    "cancel_reason",
  ],
  proposal_sites: ["name", "place"],
  proposal_lines: ["item_name", "researcher_reason", "team_note", "rule_reasons"],
  proposal_messages: ["body"],
};
const eventText = new Set([
  "notes",
  "purpose",
  "reason",
  "message",
  "name",
  "email",
  "personName",
  "personEmail",
  "requesterName",
]);
const publicTables = Object.values(s)
  .filter((value) => is(value, PgTable))
  .filter((table) => {
    const { schema, name } = getTableConfig(table);
    return (!schema || schema === "public") && !name.startsWith("seed_");
  });
interface Patch {
  table: string;
  before: string;
  changes: Record<string, unknown>;
}
interface EventPatch {
  id: string;
  actor: string;
  payload: s.JsonObject;
}

function containsPersonal(value: unknown, aliases: string[], tombstone: string): boolean {
  if (typeof value === "string") return replaceText(value, aliases, tombstone, false) !== value;
  if (Array.isArray(value)) return value.some((item) => containsPersonal(item, aliases, tombstone));
  if (value && typeof value === "object")
    return Object.entries(value).some(
      ([key, item]) =>
        containsPersonal(key, aliases, tombstone) || containsPersonal(item, aliases, tombstone),
    );
  return false;
}
function eventPayload(
  value: s.JsonValue,
  aliases: string[],
  tombstone: string,
  key = "",
): s.JsonValue {
  if (typeof value === "string") {
    const next = replaceText(value, aliases, tombstone, false);
    if (next !== value && !eventText.has(key))
      throw new Error("Person reference in protected event data requires manual review");
    return next;
  }
  if (Array.isArray(value)) return value.map((item) => eventPayload(item, aliases, tombstone, key));
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value).map(([field, item]) => {
        if (containsPersonal(field, aliases, tombstone))
          throw new Error("Person reference in protected event keys requires manual review");
        return [field, eventPayload(item, aliases, tombstone, field)];
      }),
    );
  return value;
}
async function planEquipmentText(
  tx: Transaction,
  personId: string,
  aliases: string[],
  tombstone: string,
) {
  const patches: Patch[] = [],
    events: EventPatch[] = [];
  let inspected = 0;
  for (const table of publicTables) {
    const name = getTableName(table);
    const matches = aliases.map((alias) => {
      const pattern = `%${alias.replace(/[\\%_]/g, "\\$&")}%`;
      return sql`exists(select 1 from jsonb_path_query(to_jsonb(t),'$.** ? (@.type() == "string")') item(value) where (item.value #>> '{}') ilike ${pattern})`;
    });
    const reference =
      name === "allocations"
        ? "person_id"
        : name === "requests"
          ? "requester_person_id"
          : name === "projects"
            ? "pi_person_id"
            : null;
    if (reference) matches.push(sql`to_jsonb(t)->>${reference}=${personId}`);
    const rows = await tx.execute<{ image: string }>(
      sql`select to_jsonb(t)::text as image from public.${sql.identifier(name)} t where (${sql.join(matches, sql` or `)}) limit 1001`,
    );
    inspected += rows.length;
    if (inspected > 1000) throw new Error("Person redaction exceeds reviewed row limit");
    for (const { image } of rows) {
      const row = z.record(z.string(), z.unknown()).parse(JSON.parse(image));
      if (name === "people" && row.id === personId) continue;
      if (name === "events") {
        for (const [key, value] of Object.entries(row))
          if (key !== "payload" && containsPersonal(value, aliases, tombstone))
            throw new Error("Person reference in protected event identity requires manual review");
        const before = z.record(z.string(), z.json()).parse(row.payload);
        const payload = z
          .record(z.string(), z.json())
          .parse(eventPayload(before, aliases, tombstone));
        if (JSON.stringify(before) !== JSON.stringify(payload))
          events.push({
            id: z.uuid().parse(row.id),
            actor: z.string().parse(row.actor),
            payload,
          });
        continue;
      }
      if (name === "allocations" && row.status === "active")
        throw new Error("Active custody prevents person redaction");
      const changes: Record<string, unknown> = {};
      for (const [column, value] of Object.entries(row)) {
        if (!containsPersonal(value, aliases, tombstone)) continue;
        if (!descriptive[name]?.includes(column))
          throw new Error(
            "Person reference in an unregistered or protected field requires manual review",
          );
        if (typeof value === "string")
          changes[column] = replaceText(value, aliases, tombstone, false);
        else if (Array.isArray(value) && value.every((item) => typeof item === "string"))
          changes[column] = value.map((item) => replaceText(item, aliases, tombstone, false));
        else throw new Error("Person redaction field shape requires manual review");
      }
      if (reference && row[reference] === personId) {
        if (name === "allocations") {
          changes.purpose = null;
          changes.notes = null;
          if (row.status === "planned") changes.status = "cancelled";
        }
        if (name === "requests") {
          changes.notes = null;
          if (row.status === "requested" || row.status === "approved") changes.status = "cancelled";
        }
        if (name === "projects") changes.notes = null;
      }
      if (
        Object.keys(changes).some(
          (key) => JSON.stringify(changes[key]) !== JSON.stringify(row[key]),
        )
      )
        patches.push({ table: name, before: image, changes });
    }
  }
  return { patches, events };
}

export async function redactApprovedPersonInTransaction(
  tx: Transaction,
  decisionId: string,
  operatorId: string,
  execute = false,
) {
  await tx.execute(sql`select pg_advisory_xact_lock(742013)`);
  await assertRetentionOperator(tx, operatorId);
  const decision = await loadPersonRedactionDecision(tx, decisionId, operatorId);
  const [applied] = await tx
    .select()
    .from(s.retentionOutcomes)
    .where(eq(s.retentionOutcomes.decisionId, decisionId));
  if (applied) return { ...emptyRetentionCounts(), decisions: 1, alreadyApplied: 1 };
  const person = await nonAccountPerson(tx, decision.subject.id);
  const aliases = [person.name, person.email, person.openjiiUserId].filter(
    (value): value is string => !!value,
  );
  const tombstone = `redacted:${decisionId}`;
  const seed = await planSeedTextRedactions(tx, aliases, tombstone);
  if (seed.length > 1000) throw new Error("Person seed redaction exceeds reviewed row limit");
  const plan = await planEquipmentText(tx, person.id, aliases, tombstone);
  const [requests, allocations] = await Promise.all([
    tx
      .select({ id: s.requests.id })
      .from(s.requests)
      .where(eq(s.requests.requesterPersonId, person.id))
      .limit(1001),
    tx
      .select({ id: s.allocations.id })
      .from(s.allocations)
      .where(eq(s.allocations.personId, person.id))
      .limit(1001),
  ]);
  if (requests.length > 1000 || allocations.length > 1000)
    throw new Error("Person redaction exceeds reviewed row limit");
  const result = retentionCounts.parse({
    ...emptyRetentionCounts(),
    decisions: 1,
    personRedactions: 1,
    people: 1,
    requests: requests.length,
    allocations: allocations.length,
    relatedAssets: allocations.length,
    events: plan.events.length,
    seedTextRows: seed.length,
  });
  if (!execute) return result;
  for (const patch of plan.patches) {
    const json = JSON.stringify(patch.changes);
    const changed = await tx.execute(
      sql`update public.${sql.identifier(patch.table)} t set ${sql.join(
        Object.keys(patch.changes).map(
          (column) => sql`${sql.identifier(column)}=r.${sql.identifier(column)}`,
        ),
        sql`, `,
      )} from jsonb_populate_record(null::public.${sql.identifier(patch.table)},${json}::jsonb) r where to_jsonb(t)=${patch.before}::jsonb returning 1`,
    );
    if (changed.length !== 1) throw new Error("Person text changed after review");
  }
  for (const event of plan.events) {
    await tx.execute(
      sql`insert into privacy_owner.event_redactions(event_id,decision_id,actor,payload) values(${event.id},${decisionId},${event.actor},${JSON.stringify(event.payload)}::jsonb)`,
    );
    await tx.update(s.events).set({ payload: event.payload }).where(eq(s.events.id, event.id));
  }
  await redactSeedTextForPersonDecision(tx, decisionId, seed);
  await tx
    .update(s.people)
    .set({
      name: "Former contact",
      email: null,
      openjiiUserId: null,
      userId: null,
      deactivatedAt: new Date(),
    })
    .where(eq(s.people.id, person.id));
  await tx.insert(s.events).values({
    actor: operatorId,
    kind: "privacy_person_redacted",
    payload: {
      personId: person.id,
      decisionId,
      eventsRedacted: plan.events.length,
      seedTextRowsRedacted: seed.length,
      custodyRecordsPreserved: allocations.length,
    },
  });
  await tx.insert(s.retentionOutcomes).values({ decisionId, operatorId, counts: result });
  return result;
}
