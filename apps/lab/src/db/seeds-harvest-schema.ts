import { sql } from "drizzle-orm";
import {
  check,
  date,
  foreignKey,
  index,
  numeric,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import type { AnyPgColumn } from "drizzle-orm/pg-core";

import { user } from "./schema.ts";
import { seedCollections, seedCommands, seedLots, seedPackets } from "./seeds-schema.ts";
import { seedStockMovements } from "./seeds-stock-schema.ts";
import { seedSowings } from "./seeds-trials-schema.ts";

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
interface Scoped {
  organizationId: AnyPgColumn;
  collectionId: AnyPgColumn;
  id: AnyPgColumn;
}
const reference = (t: Scoped, column: AnyPgColumn, parent: Scoped) =>
  foreignKey({
    columns: [t.organizationId, t.collectionId, column],
    foreignColumns: [parent.organizationId, parent.collectionId, parent.id],
  });
const scope = (t: Scoped, name: string) => [
  unique(`${name}_scope`).on(t.organizationId, t.collectionId, t.id),
  foreignKey({
    columns: [t.organizationId, t.collectionId],
    foreignColumns: [seedCollections.organizationId, seedCollections.id],
  }),
];
export const seedHarvests = pgTable(
  "seed_harvests",
  {
    ...identity(),
    commandId: uuid("command_id").notNull(),
    kind: text("kind").notNull(),
    sourceSowingId: uuid("source_sowing_id"),
    lotId: uuid("lot_id").notNull(),
    packetId: uuid("packet_id").notNull(),
    movementId: uuid("movement_id"),
    occurredOn: date("occurred_on").notNull(),
    amount: numeric("amount", { precision: 20, scale: 3 }),
    stockUnit: text("stock_unit").notNull(),
  },
  (t) => [
    ...scope(t, "seed_harvest"),
    reference(t, t.commandId, seedCommands),
    reference(t, t.sourceSowingId, seedSowings),
    reference(t, t.lotId, seedLots),
    foreignKey({
      columns: [t.organizationId, t.collectionId, t.packetId, t.movementId],
      foreignColumns: [
        seedStockMovements.organizationId,
        seedStockMovements.collectionId,
        seedStockMovements.packetId,
        seedStockMovements.id,
      ],
    }),
    foreignKey({
      columns: [t.organizationId, t.collectionId, t.lotId, t.packetId],
      foreignColumns: [
        seedPackets.organizationId,
        seedPackets.collectionId,
        seedPackets.lotId,
        seedPackets.id,
      ],
    }),
    unique("seed_harvest_lot_scope").on(t.organizationId, t.collectionId, t.lotId, t.id),
    unique("seed_harvest_lot").on(t.organizationId, t.collectionId, t.lotId),
    unique("seed_harvest_packet").on(t.organizationId, t.collectionId, t.packetId),
    check(
      "seed_harvest_kind",
      sql`(${t.kind}='harvest' and ${t.sourceSowingId} is not null) or (${t.kind}='cross' and ${t.sourceSowingId} is null)`,
    ),
    check(
      "seed_harvest_amount",
      sql`${t.stockUnit} in ('grams','seeds') and (${t.amount} is null or (${t.amount}>=0 and (${t.stockUnit}<>'seeds' or ${t.amount}=trunc(${t.amount})))) and ((${t.amount} is null)=(${t.movementId} is null))`,
    ),
    index("seed_harvest_source").on(t.organizationId, t.collectionId, t.sourceSowingId),
  ],
);
export const seedLotParents = pgTable(
  "seed_lot_parents",
  {
    ...identity(),
    harvestId: uuid("harvest_id").notNull(),
    childLotId: uuid("child_lot_id").notNull(),
    parentLotId: uuid("parent_lot_id"),
    role: text("role").notNull(),
  },
  (t) => [
    ...scope(t, "seed_lot_parent"),
    foreignKey({
      columns: [t.organizationId, t.collectionId, t.childLotId, t.harvestId],
      foreignColumns: [
        seedHarvests.organizationId,
        seedHarvests.collectionId,
        seedHarvests.lotId,
        seedHarvests.id,
      ],
    }),
    reference(t, t.childLotId, seedLots),
    reference(t, t.parentLotId, seedLots),
    unique("seed_lot_parent_role").on(t.organizationId, t.collectionId, t.childLotId, t.role),
    check("seed_lot_parent_role_kind", sql`${t.role} in ('sown','maternal','paternal')`),
    check(
      "seed_lot_parent_not_self",
      sql`${t.parentLotId} is null or ${t.parentLotId}<>${t.childLotId}`,
    ),
    index("seed_lot_parent_reverse").on(t.organizationId, t.collectionId, t.parentLotId),
  ],
);
