import { sql } from "drizzle-orm";
import {
  bigint,
  check,
  foreignKey,
  index,
  numeric,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";

import { user } from "./schema.ts";
import { seedCollections, seedCommands, seedPackets } from "./seeds-schema.ts";

export const seedStockMovements = pgTable(
  "seed_stock_movements",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    organizationId: text("organization_id").notNull(),
    collectionId: uuid("collection_id").notNull(),
    actorId: text("actor_id")
      .notNull()
      .references(() => user.id),
    createdAt: timestamp("created_at", { withTimezone: true })
      .default(sql`clock_timestamp()`)
      .notNull(),
    sequence: bigint("sequence", { mode: "number" }).generatedAlwaysAsIdentity().notNull(),
    packetId: uuid("packet_id").notNull(),
    commandId: uuid("command_id").notNull(),
    kind: text("kind").notNull(),
    unit: text("unit").notNull(),
    delta: numeric("delta", { precision: 20, scale: 3 }).notNull(),
    before: numeric("before_amount", { precision: 20, scale: 3 }),
    after: numeric("after_amount", { precision: 20, scale: 3 }).notNull(),
    correctsMovementId: uuid("corrects_movement_id"),
    reason: text("reason").notNull(),
  },
  (t) => [
    unique("seed_stock_scope").on(t.organizationId, t.collectionId, t.id),
    unique("seed_stock_packet_scope").on(t.organizationId, t.collectionId, t.packetId, t.id),
    foreignKey({
      columns: [t.organizationId, t.collectionId],
      foreignColumns: [seedCollections.organizationId, seedCollections.id],
    }),
    foreignKey({
      columns: [t.organizationId, t.collectionId, t.packetId],
      foreignColumns: [seedPackets.organizationId, seedPackets.collectionId, seedPackets.id],
    }),
    foreignKey({
      columns: [t.organizationId, t.collectionId, t.commandId],
      foreignColumns: [seedCommands.organizationId, seedCommands.collectionId, seedCommands.id],
    }),
    foreignKey({
      columns: [t.organizationId, t.collectionId, t.packetId, t.correctsMovementId],
      foreignColumns: [t.organizationId, t.collectionId, t.packetId, t.id],
    }),
    index("seed_stock_packet_time").on(t.organizationId, t.collectionId, t.packetId, t.sequence),
    check("seed_stock_kind", sql`${t.kind} in ('receipt','withdrawal','correction')`),
    check("seed_stock_unit", sql`${t.unit} in ('grams','seeds')`),
    check("seed_stock_reason", sql`length(trim(${t.reason})) between 1 and 2000`),
    check(
      "seed_stock_nonnegative",
      sql`${t.after} >= 0 and (${t.before} is null or ${t.before} >= 0)`,
    ),
    check(
      "seed_stock_integral",
      sql`${t.unit} <> 'seeds' or (${t.delta} = trunc(${t.delta}) and ${t.after} = trunc(${t.after}) and (${t.before} is null or ${t.before} = trunc(${t.before})))`,
    ),
    check(
      "seed_stock_arithmetic",
      sql`(${t.before} is null and ${t.kind} = 'receipt' and ${t.after} = ${t.delta}) or (${t.before} is not null and ${t.after} = ${t.before} + ${t.delta})`,
    ),
    check(
      "seed_stock_direction",
      sql`(${t.kind} = 'receipt' and ${t.delta} >= 0 and ${t.correctsMovementId} is null) or (${t.kind} = 'withdrawal' and ${t.delta} < 0 and ${t.correctsMovementId} is null) or (${t.kind} = 'correction' and ${t.correctsMovementId} is not null and ${t.correctsMovementId} <> ${t.id})`,
    ),
  ],
);
