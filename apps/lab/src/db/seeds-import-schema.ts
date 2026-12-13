import { sql } from "drizzle-orm";
import {
  check,
  foreignKey,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";

import { user } from "./schema.ts";
import type { JsonObject } from "./schema.ts";
import { seedCollections, seedCommands } from "./seeds-schema.ts";

export const seedImports = pgTable(
  "seed_imports",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    organizationId: text("organization_id").notNull(),
    collectionId: uuid("collection_id").notNull(),
    actorId: text("actor_id")
      .notNull()
      .references(() => user.id),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .default(sql`clock_timestamp()`),
    commandId: uuid("command_id").notNull(),
    digest: text("digest").notNull(),
    formatVersion: text("format_version").notNull(),
    rowCount: integer("row_count").notNull(),
    rowIds: jsonb("row_ids").$type<JsonObject[]>().notNull(),
  },
  (t) => [
    unique("seed_import_scope").on(t.organizationId, t.collectionId, t.id),
    unique("seed_import_digest").on(t.organizationId, t.collectionId, t.digest),
    unique("seed_import_command").on(t.organizationId, t.collectionId, t.commandId),
    foreignKey({
      columns: [t.organizationId, t.collectionId],
      foreignColumns: [seedCollections.organizationId, seedCollections.id],
    }),
    foreignKey({
      columns: [t.organizationId, t.collectionId, t.commandId],
      foreignColumns: [seedCommands.organizationId, seedCommands.collectionId, seedCommands.id],
    }),
    check("seed_import_digest_shape", sql`${t.digest} ~ '^[0-9a-f]{64}$'`),
    check("seed_import_format", sql`${t.formatVersion} = 'seed-csv-v1'`),
    check(
      "seed_import_rows",
      sql`${t.rowCount} between 1 and 1000 and jsonb_array_length(${t.rowIds}) = ${t.rowCount}`,
    ),
  ],
);
