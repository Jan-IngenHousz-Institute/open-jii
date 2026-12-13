import { sql } from "drizzle-orm";
import { boolean, foreignKey, pgTable, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";

import { user } from "./schema.ts";
import { seedHarvests } from "./seeds-harvest-schema.ts";
import {
  seedCollections,
  seedCommands,
  seedEvents,
  seedGenotypes,
  seedLots,
} from "./seeds-schema.ts";
export const seedLotGenotypeAssignments = pgTable(
  "seed_lot_genotype_assignments",
  {
    id: uuid("id").primaryKey(),
    organizationId: text("organization_id").notNull(),
    collectionId: uuid("collection_id").notNull(),
    actorId: text("actor_id")
      .notNull()
      .references(() => user.id),
    createdAt: timestamp("created_at", { withTimezone: true })
      .default(sql`clock_timestamp()`)
      .notNull(),
    commandId: uuid("command_id").notNull(),
    crossId: uuid("cross_id").notNull(),
    lotId: uuid("lot_id").notNull(),
    genotypeId: uuid("genotype_id").notNull(),
    createdGenotype: boolean("created_genotype").notNull(),
  },
  (t) => [
    unique("seed_genotype_assignment_scope").on(t.organizationId, t.collectionId, t.id),
    unique("seed_genotype_assignment_lot").on(t.organizationId, t.collectionId, t.lotId),
    unique("seed_genotype_assignment_command").on(t.organizationId, t.collectionId, t.commandId),
    foreignKey({
      name: "seed_genotype_assignment_collection_fk",
      columns: [t.organizationId, t.collectionId],
      foreignColumns: [seedCollections.organizationId, seedCollections.id],
    }),
    foreignKey({
      name: "seed_genotype_assignment_lot_fk",
      columns: [t.organizationId, t.collectionId, t.lotId],
      foreignColumns: [seedLots.organizationId, seedLots.collectionId, seedLots.id],
    }),
    foreignKey({
      name: "seed_genotype_assignment_genotype_fk",
      columns: [t.organizationId, t.collectionId, t.genotypeId],
      foreignColumns: [seedGenotypes.organizationId, seedGenotypes.collectionId, seedGenotypes.id],
    }),
    foreignKey({
      name: "seed_genotype_assignment_cross_fk",
      columns: [t.organizationId, t.collectionId, t.lotId, t.crossId],
      foreignColumns: [
        seedHarvests.organizationId,
        seedHarvests.collectionId,
        seedHarvests.lotId,
        seedHarvests.id,
      ],
    }),
    foreignKey({
      name: "seed_genotype_assignment_command_fk",
      columns: [t.organizationId, t.collectionId, t.commandId],
      foreignColumns: [seedCommands.organizationId, seedCommands.collectionId, seedCommands.id],
    }),
    foreignKey({
      name: "seed_genotype_assignment_event_fk",
      columns: [t.organizationId, t.collectionId, t.id],
      foreignColumns: [seedEvents.organizationId, seedEvents.collectionId, seedEvents.id],
    }),
  ],
);
