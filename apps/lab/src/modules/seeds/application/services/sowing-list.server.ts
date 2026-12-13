import { and, eq, inArray, isNull } from "drizzle-orm";

import type { Transaction } from "../../../../common/transaction.server.ts";
import type { Database } from "../../../../db/client.server.ts";
import * as s from "../../../../db/schema.ts";
import type { SeedScope } from "../../core/models/seed-access.ts";
import { SeedError } from "../../core/models/seed-error.ts";
import type {
  SowingListInput,
  SowingListPreviewRow,
  SowingListRow,
} from "../../core/models/sowing-list.ts";
import { formatSeedAmount, parseSeedAmount } from "../../core/rules/seed-amount.ts";
import type { SeedStockUnit } from "../../core/rules/seed-amount.ts";
import { seedWhere } from "../../infrastructure/repositories/seed-scope.server.ts";

export async function findSowingListReceiptRecord(
  tx: Database | Transaction,
  scope: SeedScope,
  requestId: string,
) {
  return (
    await tx
      .select()
      .from(s.seedCommands)
      .where(seedWhere(scope, s.seedCommands, eq(s.seedCommands.requestId, requestId)))
  )[0];
}

export async function resolveSowingList(
  tx: Transaction,
  scope: SeedScope,
  input: SowingListInput,
  rows: SowingListRow[],
) {
  const [trial] = await tx
    .select({ id: s.seedTrials.id })
    .from(s.seedTrials)
    .where(seedWhere(scope, s.seedTrials, eq(s.seedTrials.id, input.trialId)));
  if (!trial) throw new SeedError("Seed record was not found");
  const lots = await tx
    .select({ id: s.seedLots.id, code: s.seedLots.code })
    .from(s.seedLots)
    .where(
      seedWhere(
        scope,
        s.seedLots,
        inArray(s.seedLots.code, [...new Set(rows.map((r) => r.lotCode))]),
      ),
    );
  const packets = lots.length
    ? await tx
        .select({
          id: s.seedPackets.id,
          code: s.seedPackets.code,
          lotId: s.seedPackets.lotId,
          stockUnit: s.seedPackets.stockUnit,
          balance: s.seedPackets.balance,
        })
        .from(s.seedPackets)
        .where(
          seedWhere(
            scope,
            s.seedPackets,
            inArray(
              s.seedPackets.lotId,
              lots.map((l) => l.id),
            ),
          ),
        )
    : [];
  const plots = await tx
    .select({
      id: s.seedPlots.id,
      identifier: s.seedPlots.identifier,
      replicate: s.seedPlots.replicate,
    })
    .from(s.seedPlots)
    .where(
      seedWhere(
        scope,
        s.seedPlots,
        and(
          eq(s.seedPlots.trialId, input.trialId),
          inArray(
            s.seedPlots.identifier,
            rows.map((r) => r.identifier),
          ),
        ),
      ),
    );
  const plotIds = plots.map((p) => p.id);
  const drafts = plotIds.length
    ? await tx
        .select({ plotId: s.seedSowingDrafts.plotId })
        .from(s.seedSowingDrafts)
        .where(seedWhere(scope, s.seedSowingDrafts, inArray(s.seedSowingDrafts.plotId, plotIds)))
    : [];
  const active = plotIds.length
    ? await tx
        .select({ plotId: s.seedSowings.plotId })
        .from(s.seedSowings)
        .leftJoin(
          s.seedSowingCancellations,
          seedWhere(
            scope,
            s.seedSowingCancellations,
            eq(s.seedSowingCancellations.sowingId, s.seedSowings.id),
          ),
        )
        .where(
          seedWhere(
            scope,
            s.seedSowings,
            and(inArray(s.seedSowings.plotId, plotIds), isNull(s.seedSowingCancellations.id)),
          ),
        )
    : [];
  const duplicate = new Set(
    rows
      .filter((row, index) => rows.findIndex((r) => r.identifier === row.identifier) !== index)
      .map((r) => r.identifier),
  );
  const remaining = new Map<string, bigint>();
  const planned: {
    row: SowingListPreviewRow;
    plot: (typeof plots)[number] | undefined;
    packet: (typeof packets)[number] | undefined;
    stockUnit: SeedStockUnit | null;
  }[] = [];
  for (const source of rows) {
    const row: SowingListPreviewRow = {
      ...source,
      id: String(source.row),
      unit: null,
      errors: [],
    };
    if (!row.identifier.trim() || row.identifier.length > 200 || row.replicate.length > 200)
      row.errors.push(
        "Use a plot label of 1–200 characters and replicate of at most 200 characters.",
      );
    if (duplicate.has(row.identifier))
      row.errors.push("Plot identifier occurs more than once in this list.");
    const plot = plots.find((p) => p.identifier === row.identifier);
    if (plot && plot.replicate !== row.replicate)
      row.errors.push("The saved plot has a different replicate.");
    if (plot && drafts.some((d) => d.plotId === plot.id))
      row.errors.push("This plot already has a draft. Edit or remove it before importing.");
    if (plot && active.some((a) => a.plotId === plot.id))
      row.errors.push("This plot already has a confirmed sowing.");
    const lot = lots.find((l) => l.code === row.lotCode);
    const candidates = lot
      ? packets.filter((p) => p.lotId === lot.id && (!row.packetCode || p.code === row.packetCode))
      : [];
    const packet = candidates.length === 1 ? candidates[0] : undefined;
    if (!lot) row.errors.push("Unknown lot code in this collection.");
    else if (!packet)
      row.errors.push(
        row.packetCode
          ? "Packet code does not identify one packet of this lot."
          : "Add packet_code to choose one packet, or use the individual draft flow.",
      );
    const stockUnit =
      packet?.stockUnit === "seeds" || packet?.stockUnit === "grams" ? packet.stockUnit : null;
    if (packet && !stockUnit) row.errors.push("The packet stock unit is unavailable.");
    if (packet && stockUnit) {
      row.packetCode = packet.code;
      row.unit = stockUnit;
      try {
        const amount = parseSeedAmount(row.amount, stockUnit);
        if (amount <= 0n) throw new Error("positive");
        row.amount = formatSeedAmount(amount, stockUnit);
        if (packet.balance === null)
          row.errors.push("Stock is unknown. Record its balance before sowing.");
        else {
          const available = remaining.get(packet.id) ?? parseSeedAmount(packet.balance, "grams");
          if (amount > available)
            row.errors.push("Too little seed for this row and earlier rows using this packet.");
          // Include every valid amount, even an overdraw, so later rows cannot look ready.
          remaining.set(packet.id, available - amount);
        }
      } catch {
        row.errors.push(
          stockUnit === "seeds"
            ? "Enter a positive whole number of seeds."
            : "Enter positive grams with at most three decimal places.",
        );
      }
    }
    planned.push({ row, plot, packet, stockUnit });
  }
  return planned;
}
