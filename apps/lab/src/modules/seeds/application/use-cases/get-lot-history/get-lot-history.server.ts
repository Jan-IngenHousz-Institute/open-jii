import { and, asc, eq, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

import type { Database } from "../../../../../db/client.server.ts";
import * as s from "../../../../../db/schema.ts";
import type { SeedHistoryEvent } from "../../../core/models/history.ts";
import { SeedError } from "../../../core/models/seed-error.ts";
import { seedWhere } from "../../../infrastructure/repositories/seed-scope.server.ts";
import type { SeedAuthorization } from "../../services/seed-authorization.server.ts";
import { seedRead } from "../../services/seed-store.server.ts";

const fromPlace = alias(s.seedPlaces, "history_from_place");

const toPlace = alias(s.seedPlaces, "history_to_place");

const titles: Record<string, string> = {
  lot_created: "Lot registered",
  lot_genotype_assigned: "Genotype assigned",
  stock_received: "Stock received",
  stock_withdrawn: "Stock withdrawn",
  stock_corrected: "Stock corrected",
  stock_count_reset: "Stock count reset",
  packet_moved: "Packet moved",
  observation_recorded: "Observation recorded",
  observation_corrected: "Observation corrected",
  sowing_confirmed: "Sowing confirmed",
  sowing_cancelled: "Sowing cancelled",
  sowing_draft_saved: "Sowing draft saved",
  sowing_draft_removed: "Sowing draft removed",
};

function category(kind: string): SeedHistoryEvent["category"] {
  if (["stock_received", "stock_withdrawn", "stock_corrected", "stock_count_reset"].includes(kind))
    return "stock";
  if (kind === "packet_moved") return "moves";
  if (["observation_recorded", "observation_corrected"].includes(kind)) return "observations";
  return "other";
}

// PostgreSQL numeric stays decimal text; never round it through a JS number.
function decimal(value: string) {
  return value.replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "");
}

export function getLotHistory(db: Database, authorize: SeedAuthorization, lotId: string) {
  return seedRead(authorize, async (scope) => {
    // One scoped SQL snapshot includes the lot, immutable events and movement
    // facts, so a concurrent command cannot leave half its history in this read.
    const rows = await db
      .select({
        lot: { id: s.seedLots.id, code: s.seedLots.code },
        event: {
          id: s.seedEvents.id,
          sequence: s.seedEvents.sequence,
          createdAt: s.seedEvents.createdAt,
          kind: s.seedEvents.kind,
          correctsId: s.seedEvents.correctsId,
          reason: s.seedEvents.reason,
        },
        fromPlaceId: sql<string | null>`${s.seedEvents.payload}->>'fromPlaceId'`,
        toPlaceId: sql<string | null>`${s.seedEvents.payload}->>'toPlaceId'`,
        fromPlaceName: fromPlace.name,
        toPlaceName: toPlace.name,
        actorName: s.user.name,
        assignmentGenotype: {
          id: s.seedGenotypes.id,
          code: s.seedGenotypes.code,
          name: s.seedGenotypes.name,
        },
        assignmentCreated: s.seedLotGenotypeAssignments.createdGenotype,
        trial: { id: s.seedTrials.id, code: s.seedTrials.code },
        plot: {
          identifier: s.seedPlots.identifier,
          replicate: s.seedPlots.replicate,
        },
        packet: { id: s.seedPackets.id, code: s.seedPackets.code },
        stock: {
          delta: s.seedStockMovements.delta,
          before: s.seedStockMovements.before,
          after: s.seedStockMovements.after,
          unit: s.seedStockMovements.unit,
        },
      })
      .from(s.seedLots)
      .leftJoin(s.seedEvents, seedWhere(scope, s.seedEvents, eq(s.seedEvents.lotId, s.seedLots.id)))
      .leftJoin(s.user, eq(s.user.id, s.seedEvents.actorId))
      .leftJoin(
        s.seedLotGenotypeAssignments,
        seedWhere(
          scope,
          s.seedLotGenotypeAssignments,
          and(
            eq(s.seedLotGenotypeAssignments.id, s.seedEvents.id),
            eq(s.seedLotGenotypeAssignments.lotId, s.seedLots.id),
            eq(s.seedEvents.kind, "lot_genotype_assigned"),
          ),
        ),
      )
      .leftJoin(
        s.seedGenotypes,
        seedWhere(
          scope,
          s.seedGenotypes,
          eq(s.seedGenotypes.id, s.seedLotGenotypeAssignments.genotypeId),
        ),
      )
      .leftJoin(
        fromPlace,
        seedWhere(
          scope,
          fromPlace,
          and(
            eq(s.seedEvents.kind, "packet_moved"),
            sql`${fromPlace.id}::text=${s.seedEvents.payload}->>'fromPlaceId'`,
          ),
        ),
      )
      .leftJoin(
        toPlace,
        seedWhere(
          scope,
          toPlace,
          and(
            eq(s.seedEvents.kind, "packet_moved"),
            sql`${toPlace.id}::text=${s.seedEvents.payload}->>'toPlaceId'`,
          ),
        ),
      )
      .leftJoin(
        s.seedPackets,
        seedWhere(
          scope,
          s.seedPackets,
          and(eq(s.seedPackets.id, s.seedEvents.packetId), eq(s.seedPackets.lotId, s.seedLots.id)),
        ),
      )
      .leftJoin(
        s.seedTrials,
        seedWhere(
          scope,
          s.seedTrials,
          and(
            sql`${s.seedEvents.kind} IN ('sowing_confirmed', 'sowing_cancelled', 'sowing_draft_saved', 'sowing_draft_removed')`,
            sql`${s.seedTrials.id}::text=${s.seedEvents.payload}->>'trialId'`,
          ),
        ),
      )
      .leftJoin(
        s.seedPlots,
        seedWhere(
          scope,
          s.seedPlots,
          and(
            eq(s.seedPlots.trialId, s.seedTrials.id),
            sql`${s.seedPlots.id}::text=${s.seedEvents.payload}->>'plotId'`,
          ),
        ),
      )
      .leftJoin(
        s.seedStockMovements,
        seedWhere(
          scope,
          s.seedStockMovements,
          and(
            eq(s.seedStockMovements.id, s.seedEvents.id),
            eq(s.seedStockMovements.packetId, s.seedEvents.packetId),
          ),
        ),
      )
      .where(seedWhere(scope, s.seedLots, eq(s.seedLots.id, lotId)))
      .orderBy(asc(s.seedEvents.sequence));
    const lot = rows[0]?.lot;
    if (!lot) throw new SeedError("Seed record was not found");
    const events: SeedHistoryEvent[] = rows.flatMap((row) => {
      if (!row.event) return [];
      const event = row.event,
        unit = row.stock?.unit;
      return [
        {
          id: event.id,
          sequence: event.sequence,
          createdAt: event.createdAt,
          actorName: row.actorName ?? "Former account",
          title: titles[event.kind] ?? "Recorded seed event",
          category: category(event.kind),
          correctsId: event.correctsId,
          reason: event.reason,
          genotypeAssignment:
            row.assignmentGenotype && row.assignmentCreated !== null
              ? {
                  ...row.assignmentGenotype,
                  createdGenotype: row.assignmentCreated,
                }
              : null,
          trial:
            row.trial && row.plot
              ? {
                  id: row.trial.id,
                  code: row.trial.code,
                  plot: row.plot.identifier,
                  replicate: row.plot.replicate,
                }
              : null,
          packet: row.packet,
          move:
            event.kind === "packet_moved"
              ? {
                  from:
                    row.fromPlaceId === null
                      ? "Not stored"
                      : (row.fromPlaceName ?? "Place unavailable"),
                  to:
                    row.toPlaceId === null
                      ? "Not stored"
                      : (row.toPlaceName ?? "Place unavailable"),
                }
              : null,
          stock:
            row.stock && (unit === "grams" || unit === "seeds")
              ? {
                  delta: decimal(row.stock.delta),
                  before: row.stock.before === null ? null : decimal(row.stock.before),
                  after: decimal(row.stock.after),
                  unit,
                }
              : null,
        },
      ];
    });
    return { lot, events };
  });
}
