import { sql } from "drizzle-orm";
import {
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgSchema,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

import type { RetentionDecision } from "../modules/privacy/core/models/retention.ts";

const privacyOwner = pgSchema("privacy_owner");
const ts = (name: string) => timestamp(name, { withTimezone: true });
// No subject FK: the replay ledger must survive deletion and older restores.
export const retentionSets = privacyOwner.table(
  "retention_sets",
  {
    id: uuid("id").primaryKey(),
    schemaVersion: integer("schema_version").notNull(),
    objectVersion: text("object_version").notNull(),
    manifestDigest: text("manifest_digest").notNull(),
    canonical: text("canonical").notNull(),
    issuedAt: ts("issued_at").notNull(),
    registeredBy: text("registered_by").notNull(),
    registeredAt: ts("registered_at").notNull().defaultNow(),
  },
  (t) => [
    check("retention_schema_version", sql`${t.schemaVersion}=1`),
    check("retention_manifest_size", sql`octet_length(${t.canonical}) <= 262144`),
    check("retention_digest", sql`${t.manifestDigest} ~ '^[a-f0-9]{64}$'`),
  ],
);
export const retentionDecisions = privacyOwner.table(
  "retention_decisions",
  {
    id: uuid("id").primaryKey(),
    setId: uuid("set_id")
      .notNull()
      .references(() => retentionSets.id),
    subjectKind: text("subject_kind").notNull(),
    subjectId: text("subject_id").notNull(),
    kind: text("kind").notNull(),
    dueAt: ts("due_at").notNull(),
    supersedes: uuid("supersedes"),
    decision: jsonb("decision").$type<RetentionDecision>().notNull(),
  },
  (t) => [
    foreignKey({
      columns: [t.supersedes],
      foreignColumns: [t.id],
      name: "retention_supersedes_fk",
    }),
    index("retention_subject_idx").on(t.subjectKind, t.subjectId),
    index("retention_due_idx").on(t.dueAt),
    uniqueIndex("retention_supersedes_unique").on(t.supersedes),
    check("retention_subject_kind", sql`${t.subjectKind} in ('account','person')`),
    check("retention_decision_kind", sql`${t.kind} in ('retain','erase_account','redact_person')`),
  ],
);
export const retentionOutcomes = privacyOwner.table("retention_outcomes", {
  decisionId: uuid("decision_id")
    .primaryKey()
    .references(() => retentionDecisions.id),
  operatorId: text("operator_id").notNull(),
  completedAt: ts("completed_at").notNull().defaultNow(),
  // Strict numeric counts only; private provenance is in the immutable decision.
  counts: jsonb("counts").$type<Record<string, number>>().notNull(),
});
