import { sql } from "drizzle-orm";
import {
  bigint,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import type { AnyPgColumn } from "drizzle-orm/pg-core";

import { user } from "./schema.ts";
import type { JsonObject } from "./schema.ts";

const ts = (name: string) => timestamp(name, { withTimezone: true });
const identity = () => ({
  id: uuid("id").defaultRandom().primaryKey(),
  organizationId: text("organization_id").notNull(),
  collectionId: uuid("collection_id").notNull(),
});
const authored = () => ({
  createdAt: ts("created_at")
    .default(sql`clock_timestamp()`)
    .notNull(),
  actorId: text("actor_id")
    .notNull()
    .references(() => user.id),
});

export const seedCollections = pgTable(
  "seed_collections",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    organizationId: text("organization_id").notNull().unique(),
    name: text("name").notNull(),
    defaultLowGrams: numeric("default_low_grams", { precision: 20, scale: 3 }),
    defaultLowSeeds: numeric("default_low_seeds", { precision: 20, scale: 3 }),
    createdAt: ts("created_at").defaultNow().notNull(),
  },
  (t) => [
    unique("seed_collections_scope").on(t.organizationId, t.id),
    check(
      "seed_collection_thresholds",
      sql`(${t.defaultLowGrams} is null or ${t.defaultLowGrams} >= 0) and (${t.defaultLowSeeds} is null or (${t.defaultLowSeeds} >= 0 and ${t.defaultLowSeeds} = trunc(${t.defaultLowSeeds})))`,
    ),
  ],
);
const collectionReference = (t: { organizationId: AnyPgColumn; collectionId: AnyPgColumn }) =>
  foreignKey({
    columns: [t.organizationId, t.collectionId],
    foreignColumns: [seedCollections.organizationId, seedCollections.id],
  });

export const seedCounters = pgTable(
  "seed_counters",
  {
    organizationId: text("organization_id").notNull(),
    collectionId: uuid("collection_id").notNull(),
    kind: text("kind").notNull(),
    nextValue: integer("next_value").notNull().default(1),
  },
  (t) => [
    primaryKey({ columns: [t.organizationId, t.collectionId, t.kind] }),
    collectionReference(t),
    check("seed_counter_positive", sql`${t.nextValue} > 0`),
    check("seed_counter_kind", sql`${t.kind} in ('genotype','lot','packet','trial')`),
  ],
);

export const seedGenotypes = pgTable(
  "seed_genotypes",
  {
    ...identity(),
    ...authored(),
    code: text("code").notNull(),
    name: text("name").notNull(),
    aliases: text("aliases")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    sourceReference: text("source_reference"),
  },
  (t) => [
    collectionReference(t),
    unique("seed_genotype_scope").on(t.organizationId, t.collectionId, t.id),
    unique("seed_genotype_code").on(t.organizationId, t.collectionId, t.code),
  ],
);

export const seedPlaces = pgTable(
  "seed_places",
  {
    ...identity(),
    ...authored(),
    name: text("name").notNull(),
    kind: text("kind").notNull(),
    parentId: uuid("parent_id"),
  },
  (t) => [
    collectionReference(t),
    unique("seed_place_scope").on(t.organizationId, t.collectionId, t.id),
    foreignKey({
      columns: [t.organizationId, t.collectionId, t.parentId],
      foreignColumns: [t.organizationId, t.collectionId, t.id],
    }),
    check("seed_place_kind", sql`${t.kind} in ('room','cabinet','box')`),
    check("seed_place_not_self", sql`${t.parentId} is null or ${t.parentId} <> ${t.id}`),
  ],
);

export const seedLots = pgTable(
  "seed_lots",
  {
    ...identity(),
    ...authored(),
    code: text("code").notNull(),
    genotypeId: uuid("genotype_id"),
    originTrial: text("origin_trial"),
    originYear: integer("origin_year"),
    originSite: text("origin_site"),
    originPlot: text("origin_plot"),
    originReplicate: text("origin_replicate"),
    agreementSummary: text("agreement_summary"),
    agreementUrl: text("agreement_url"),
    status: text("status").notNull().default("active"),
    lowStockThreshold: numeric("low_stock_threshold", {
      precision: 20,
      scale: 3,
    }),
  },
  (t) => [
    collectionReference(t),
    unique("seed_lot_scope").on(t.organizationId, t.collectionId, t.id),
    unique("seed_lot_code").on(t.organizationId, t.collectionId, t.code),
    foreignKey({
      columns: [t.organizationId, t.collectionId, t.genotypeId],
      foreignColumns: [seedGenotypes.organizationId, seedGenotypes.collectionId, seedGenotypes.id],
    }),
    index("seed_lot_genotype").on(t.organizationId, t.collectionId, t.genotypeId),
    check("seed_lot_status", sql`${t.status} in ('active','discarded','quarantined')`),
    check("seed_lot_threshold", sql`${t.lowStockThreshold} is null or ${t.lowStockThreshold} >= 0`),
  ],
);

export const seedPackets = pgTable(
  "seed_packets",
  {
    ...identity(),
    ...authored(),
    code: text("code").notNull(),
    labelCode: text("label_code").notNull().unique(),
    lotId: uuid("lot_id").notNull(),
    placeId: uuid("place_id"),
    stockUnit: text("stock_unit").notNull(),
    balance: numeric("balance", { precision: 20, scale: 3 }),
  },
  (t) => [
    collectionReference(t),
    unique("seed_packet_scope").on(t.organizationId, t.collectionId, t.id),
    unique("seed_packet_lot_scope").on(t.organizationId, t.collectionId, t.lotId, t.id),
    unique("seed_packet_code").on(t.organizationId, t.collectionId, t.code),
    foreignKey({
      columns: [t.organizationId, t.collectionId, t.lotId],
      foreignColumns: [seedLots.organizationId, seedLots.collectionId, seedLots.id],
    }),
    foreignKey({
      columns: [t.organizationId, t.collectionId, t.placeId],
      foreignColumns: [seedPlaces.organizationId, seedPlaces.collectionId, seedPlaces.id],
    }),
    index("seed_packet_lot").on(t.organizationId, t.collectionId, t.lotId),
    check("seed_packet_unit", sql`${t.stockUnit} in ('grams','seeds')`),
    check(
      "seed_packet_balance",
      sql`${t.balance} is null or (${t.balance} >= 0 and (${t.stockUnit} <> 'seeds' or ${t.balance} = trunc(${t.balance})))`,
    ),
    check("seed_label_format", sql`${t.labelCode} ~ '^S[0-9A-HJKMNP-TV-Z]{8}$'`),
  ],
);

export const seedEvents = pgTable(
  "seed_events",
  {
    ...identity(),
    ...authored(),
    sequence: bigint("sequence", { mode: "number" }).generatedAlwaysAsIdentity().notNull(),
    kind: text("kind").notNull(),
    lotId: uuid("lot_id"),
    packetId: uuid("packet_id"),
    correctsId: uuid("corrects_id"),
    reason: text("reason"),
    payload: jsonb("payload").$type<JsonObject>().notNull().default({}),
  },
  (t) => [
    collectionReference(t),
    unique("seed_event_scope").on(t.organizationId, t.collectionId, t.id),
    foreignKey({
      columns: [t.organizationId, t.collectionId, t.lotId, t.packetId],
      foreignColumns: [
        seedPackets.organizationId,
        seedPackets.collectionId,
        seedPackets.lotId,
        seedPackets.id,
      ],
    }),
    foreignKey({
      columns: [t.organizationId, t.collectionId, t.lotId],
      foreignColumns: [seedLots.organizationId, seedLots.collectionId, seedLots.id],
    }),
    foreignKey({
      columns: [t.organizationId, t.collectionId, t.packetId],
      foreignColumns: [seedPackets.organizationId, seedPackets.collectionId, seedPackets.id],
    }),
    foreignKey({
      columns: [t.organizationId, t.collectionId, t.correctsId],
      foreignColumns: [t.organizationId, t.collectionId, t.id],
    }),
    index("seed_event_lot_time").on(t.organizationId, t.collectionId, t.lotId, t.createdAt),
    check(
      "seed_event_correction_reason",
      sql`${t.correctsId} is null or (${t.correctsId} <> ${t.id} and length(trim(${t.reason})) > 0 and ${t.reason} is not null)`,
    ),
  ],
);

// Immutable receipts are shared by stock/import/sowing/harvest commands. A caller
// retry key is scoped to the collection; never store a person's profile here.
export const seedCommands = pgTable(
  "seed_commands",
  {
    ...identity(),
    ...authored(),
    requestId: uuid("request_id").notNull(),
    kind: text("kind").notNull(),
    payloadHash: text("payload_hash").notNull(),
    result: jsonb("result").$type<JsonObject>().notNull(),
  },
  (t) => [
    collectionReference(t),
    unique("seed_command_scope").on(t.organizationId, t.collectionId, t.id),
    unique("seed_command_request").on(t.organizationId, t.collectionId, t.requestId),
  ],
);
