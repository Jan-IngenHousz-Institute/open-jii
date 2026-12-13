import { sql } from "drizzle-orm";
import {
  bigint,
  check,
  customType,
  date,
  foreignKey,
  index,
  integer,
  numeric,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import type { AnyPgColumn, PgTableExtraConfigValue } from "drizzle-orm/pg-core";

import type {
  ObservationDefinition,
  ObservationValue,
} from "../modules/seeds/core/models/observation.ts";
import { user } from "./schema.ts";
import { seedCollections, seedLots } from "./seeds-schema.ts";
import { seedSowings } from "./seeds-trials-schema.ts";

// postgres.js already decodes JSON; Drizzle's jsonb decoder parses scalar strings twice.
const observationJson = customType<{
  data: ObservationValue;
  driverData: ObservationValue;
}>({
  dataType: () => "jsonb",
  toDriver: (value) => JSON.stringify(value),
  fromDriver: (value) => value,
});
const identity = () => ({
  id: uuid("id").defaultRandom().primaryKey(),
  organizationId: text("organization_id").notNull(),
  collectionId: uuid("collection_id").notNull(),
  actorId: text("actor_id")
    .notNull()
    .references(() => user.id),
  createdAt: timestamp("created_at", { withTimezone: true })
    .default(sql`clock_timestamp()`)
    .notNull(),
});
const collectionReference = (t: { organizationId: AnyPgColumn; collectionId: AnyPgColumn }) =>
  foreignKey({
    columns: [t.organizationId, t.collectionId],
    foreignColumns: [seedCollections.organizationId, seedCollections.id],
  });
export const seedObservationTypes = pgTable(
  "seed_observation_types",
  {
    ...identity(),
    currentVersionId: uuid("current_version_id"),
    builtinKey: text("builtin_key"),
  },
  (t): PgTableExtraConfigValue[] => [
    collectionReference(t),
    unique("seed_observation_type_scope").on(t.organizationId, t.collectionId, t.id),
    unique("seed_observation_builtin").on(t.organizationId, t.collectionId, t.builtinKey),
    foreignKey({
      name: "seed_observation_current_version_fk",
      columns: [t.organizationId, t.collectionId, t.id, t.currentVersionId],
      foreignColumns: [
        seedObservationTypeVersions.organizationId,
        seedObservationTypeVersions.collectionId,
        seedObservationTypeVersions.typeId,
        seedObservationTypeVersions.id,
      ],
    }),
    check(
      "seed_observation_builtin_key",
      sql`${t.builtinKey} is null or ${t.builtinKey} = 'germination'`,
    ),
  ],
);
export const seedObservationTypeVersions = pgTable(
  "seed_observation_type_versions",
  {
    ...identity(),
    typeId: uuid("type_id").notNull(),
    version: integer("version").notNull(),
    name: text("name").notNull(),
    valueKind: text("value_kind").$type<ObservationDefinition["valueKind"]>().notNull(),
    unit: text("unit"),
    min: numeric("min", { precision: 30, scale: 10 }),
    max: numeric("max", { precision: 30, scale: 10 }),
  },
  (t): PgTableExtraConfigValue[] => [
    collectionReference(t),
    unique("seed_observation_version_scope").on(t.organizationId, t.collectionId, t.id),
    unique("seed_observation_version_type_scope").on(
      t.organizationId,
      t.collectionId,
      t.typeId,
      t.id,
    ),
    unique("seed_observation_version_number").on(
      t.organizationId,
      t.collectionId,
      t.typeId,
      t.version,
    ),
    foreignKey({
      name: "seed_observation_version_type_fk",
      columns: [t.organizationId, t.collectionId, t.typeId],
      foreignColumns: [
        seedObservationTypes.organizationId,
        seedObservationTypes.collectionId,
        seedObservationTypes.id,
      ],
    }),
    check("seed_observation_version_positive", sql`${t.version}>0`),
    check("seed_observation_definition_name", sql`length(trim(${t.name})) between 1 and 100`),
    check(
      "seed_observation_value_kind",
      sql`${t.valueKind} in ('text','number','boolean','date','germination')`,
    ),
    check(
      "seed_observation_definition_range",
      sql`(${t.min} is null or ${t.max} is null or ${t.min}<=${t.max}) and (${t.valueKind} in ('number','germination') or (${t.min} is null and ${t.max} is null and ${t.unit} is null))`,
    ),
    check(
      "seed_observation_germination_definition",
      sql`${t.valueKind}<>'germination' or (${t.unit}='%' and ${t.min}=0 and ${t.max}=100 and ${t.unit} is not null and ${t.min} is not null and ${t.max} is not null)`,
    ),
  ],
);
export const seedObservations = pgTable(
  "seed_observations",
  {
    ...identity(),
    lotId: uuid("lot_id"),
    sowingId: uuid("sowing_id"),
    typeId: uuid("type_id").notNull(),
    definitionVersionId: uuid("definition_version_id").notNull(),
    sequence: bigint("sequence", { mode: "number" }).generatedAlwaysAsIdentity().notNull(),
    observedDate: date("observed_date").notNull(),
    method: text("method").notNull(),
    value: observationJson("value").notNull(),
    numericValue: numeric("numeric_value", { precision: 30, scale: 10 }),
    correctsId: uuid("corrects_id"),
    reason: text("reason"),
  },
  (t): PgTableExtraConfigValue[] => [
    collectionReference(t),
    unique("seed_observation_scope").on(t.organizationId, t.collectionId, t.id),
    unique("seed_observation_target_type_scope").on(
      t.organizationId,
      t.collectionId,
      t.lotId,
      t.typeId,
      t.id,
    ),
    unique("seed_observation_sowing_type_scope").on(
      t.organizationId,
      t.collectionId,
      t.sowingId,
      t.typeId,
      t.id,
    ),
    check(
      "seed_observation_exactly_one_target",
      sql`(${t.lotId} is not null) <> (${t.sowingId} is not null)`,
    ),
    foreignKey({
      name: "seed_observation_sowing_fk",
      columns: [t.organizationId, t.collectionId, t.sowingId],
      foreignColumns: [seedSowings.organizationId, seedSowings.collectionId, seedSowings.id],
    }),
    foreignKey({
      name: "seed_observation_sowing_correction_fk",
      columns: [t.organizationId, t.collectionId, t.sowingId, t.typeId, t.correctsId],
      foreignColumns: [t.organizationId, t.collectionId, t.sowingId, t.typeId, t.id],
    }),
    index("seed_observation_sowing_latest").on(
      t.organizationId,
      t.collectionId,
      t.sowingId,
      t.observedDate,
      t.sequence,
    ),
    unique("seed_observation_one_correction").on(t.organizationId, t.collectionId, t.correctsId),
    foreignKey({
      name: "seed_observation_lot_fk",
      columns: [t.organizationId, t.collectionId, t.lotId],
      foreignColumns: [seedLots.organizationId, seedLots.collectionId, seedLots.id],
    }),
    foreignKey({
      name: "seed_observation_definition_fk",
      columns: [t.organizationId, t.collectionId, t.typeId, t.definitionVersionId],
      foreignColumns: [
        seedObservationTypeVersions.organizationId,
        seedObservationTypeVersions.collectionId,
        seedObservationTypeVersions.typeId,
        seedObservationTypeVersions.id,
      ],
    }),
    foreignKey({
      name: "seed_observation_correction_fk",
      columns: [t.organizationId, t.collectionId, t.lotId, t.typeId, t.correctsId],
      foreignColumns: [t.organizationId, t.collectionId, t.lotId, t.typeId, t.id],
    }),
    check("seed_observation_method", sql`length(trim(${t.method})) between 1 and 1000`),
    check(
      "seed_observation_correction_reason",
      sql`(${t.correctsId} is null and ${t.reason} is null) or (${t.correctsId} is not null and ${t.correctsId}<>${t.id} and ${t.reason} is not null and length(trim(${t.reason})) between 1 and 1000)`,
    ),
    index("seed_observation_latest").on(
      t.organizationId,
      t.collectionId,
      t.lotId,
      t.typeId,
      t.observedDate,
      t.sequence,
    ),
  ],
);
