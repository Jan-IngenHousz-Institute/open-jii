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
import { seedCollections, seedCommands, seedPackets } from "./seeds-schema.ts";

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
const scope = (t: Scoped, name: string) => [
  unique(`${name}_scope`).on(t.organizationId, t.collectionId, t.id),
  foreignKey({
    columns: [t.organizationId, t.collectionId],
    foreignColumns: [seedCollections.organizationId, seedCollections.id],
  }),
];
const reference = (t: Scoped, column: AnyPgColumn, parent: Scoped) =>
  foreignKey({
    columns: [t.organizationId, t.collectionId, column],
    foreignColumns: [parent.organizationId, parent.collectionId, parent.id],
  });
export const seedTrials = pgTable(
  "seed_trials",
  {
    ...identity(),
    code: text("code").notNull(),
    name: text("name").notNull(),
    season: text("season").notNull(),
    site: text("site").notNull(),
    experimentReference: text("experiment_reference"),
  },
  (t) => [
    ...scope(t, "seed_trial"),
    unique("seed_trial_code").on(t.organizationId, t.collectionId, t.code),
  ],
);
export const seedPlots = pgTable(
  "seed_plots",
  {
    ...identity(),
    trialId: uuid("trial_id").notNull(),
    identifier: text("identifier").notNull(),
    replicate: text("replicate").notNull(),
  },
  (t) => [
    ...scope(t, "seed_plot"),
    reference(t, t.trialId, seedTrials),
    unique("seed_plot_label").on(t.organizationId, t.collectionId, t.trialId, t.identifier),
    check("seed_plot_label_nonblank", sql`length(trim(${t.identifier})) > 0`),
  ],
);
export const seedSowingDrafts = pgTable(
  "seed_sowing_drafts",
  {
    ...identity(),
    plotId: uuid("plot_id").notNull(),
    packetId: uuid("packet_id").notNull(),
    version: uuid("version").defaultRandom().notNull(),
    amount: numeric("amount", { precision: 20, scale: 3 }).notNull(),
    stockUnit: text("stock_unit").notNull(),
    sownOn: date("sown_on").notNull(),
  },
  (t) => [
    ...scope(t, "seed_sowing_draft"),
    reference(t, t.plotId, seedPlots),
    reference(t, t.packetId, seedPackets),
    unique("seed_sowing_draft_plot").on(t.organizationId, t.collectionId, t.plotId),
    check(
      "seed_draft_amount",
      sql`${t.amount} > 0 and ${t.stockUnit} in ('grams','seeds') and (${t.stockUnit} <> 'seeds' or ${t.amount} = trunc(${t.amount}))`,
    ),
  ],
);
export const seedSowings = pgTable(
  "seed_sowings",
  {
    ...identity(),
    plotId: uuid("plot_id").notNull(),
    packetId: uuid("packet_id").notNull(),
    commandId: uuid("command_id").notNull(),
    amount: numeric("amount", { precision: 20, scale: 3 }).notNull(),
    stockUnit: text("stock_unit").notNull(),
    sownOn: date("sown_on").notNull(),
  },
  (t) => [
    ...scope(t, "seed_sowing"),
    reference(t, t.plotId, seedPlots),
    reference(t, t.packetId, seedPackets),
    reference(t, t.commandId, seedCommands),
    index("seed_sowing_plot").on(t.organizationId, t.collectionId, t.plotId),
    check(
      "seed_sowing_amount",
      sql`${t.amount} > 0 and ${t.stockUnit} in ('grams','seeds') and (${t.stockUnit} <> 'seeds' or ${t.amount} = trunc(${t.amount}))`,
    ),
  ],
);
export const seedSowingCancellations = pgTable(
  "seed_sowing_cancellations",
  {
    ...identity(),
    sowingId: uuid("sowing_id").notNull(),
    commandId: uuid("command_id").notNull(),
    returnedAmount: numeric("returned_amount", {
      precision: 20,
      scale: 3,
    }).notNull(),
    reason: text("reason").notNull(),
  },
  (t) => [
    ...scope(t, "seed_sowing_cancellation"),
    reference(t, t.sowingId, seedSowings),
    reference(t, t.commandId, seedCommands),
    unique("seed_sowing_cancel_once").on(t.organizationId, t.collectionId, t.sowingId),
    check(
      "seed_sowing_return_nonnegative",
      sql`${t.returnedAmount} >= 0 and length(trim(${t.reason})) > 0`,
    ),
  ],
);
