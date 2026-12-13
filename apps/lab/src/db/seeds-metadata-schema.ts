import { sql } from "drizzle-orm";
import {
  check,
  foreignKey,
  index,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";

import { user } from "./schema.ts";
import { seedCollections, seedCommands } from "./seeds-schema.ts";
import { seedTrials } from "./seeds-trials-schema.ts";

export const seedMetadataExports = pgTable(
  "seed_metadata_exports",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    organizationId: text("organization_id").notNull(),
    collectionId: uuid("collection_id").notNull(),
    actorId: text("actor_id")
      .notNull()
      .references(() => user.id),
    createdAt: timestamp("created_at", { withTimezone: true, precision: 3 })
      .default(sql`clock_timestamp()`)
      .notNull(),
    trialId: uuid("trial_id").notNull(),
    commandId: uuid("command_id").notNull(),
    fieldKeys: text("field_keys").array().notNull(),
  },
  (t) => [
    unique("seed_metadata_export_scope").on(t.organizationId, t.collectionId, t.id),
    unique("seed_metadata_export_command").on(t.organizationId, t.collectionId, t.commandId),
    foreignKey({
      columns: [t.organizationId, t.collectionId],
      foreignColumns: [seedCollections.organizationId, seedCollections.id],
    }),
    foreignKey({
      columns: [t.organizationId, t.collectionId, t.trialId],
      foreignColumns: [seedTrials.organizationId, seedTrials.collectionId, seedTrials.id],
    }),
    foreignKey({
      columns: [t.organizationId, t.collectionId, t.commandId],
      foreignColumns: [seedCommands.organizationId, seedCommands.collectionId, seedCommands.id],
    }),
    index("seed_metadata_export_history").on(
      t.organizationId,
      t.collectionId,
      t.trialId,
      t.createdAt,
      t.id,
    ),
    check(
      "seed_metadata_export_fields",
      sql`cardinality(${t.fieldKeys}) between 3 and 13 and array_position(${t.fieldKeys}, NULL) is null and ${t.fieldKeys} @> ARRAY['plot_id','lot_code','sowing_state']::text[] and ${t.fieldKeys} <@ ARRAY['plot_id','lot_code','sowing_state','genotype_code','genotype','origin_trial','origin_year','origin_site','origin_plot','origin_replicate','sowing_date','trial_code','replicate']::text[]`,
    ),
  ],
);
