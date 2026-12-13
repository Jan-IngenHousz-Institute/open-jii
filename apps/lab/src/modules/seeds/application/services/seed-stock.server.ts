import { eq, inArray } from "drizzle-orm";

import type { Transaction } from "../../../../common/transaction.server.ts";
import * as s from "../../../../db/schema.ts";
import type { SeedScope } from "../../core/models/seed-access.ts";
import { SeedError } from "../../core/models/seed-error.ts";
import {
  formatSeedAmount,
  parseSeedAmount,
  storedSeedAmount,
  storedStockUnit,
} from "../../core/rules/seed-amount.ts";
import type { SeedStockUnit } from "../../core/rules/seed-amount.ts";
import { seedWhere } from "../../infrastructure/repositories/seed-scope.server.ts";
import { assertSeedCommandContext } from "./seed-command.server.ts";
import type { SeedCommandContext } from "./seed-command.server.ts";
import { seedTransactionState } from "./seed-store.server.ts";

// oxlint-disable-next-line typescript/consistent-type-definitions -- JSON payloads require the implicit index signature of a type alias.
type StockTarget = {
  id: string;
  packetId: string;
  unit: SeedStockUnit;
  reason: string;
};
export type SeedStockMovementInput = StockTarget &
  (
    | {
        kind: "receipt" | "withdrawal";
        amount: string;
      }
    | {
        kind: "correction";
        correction: "delta" | "count_reset";
        amount: string;
        correctsMovementId: string;
      }
  );
export interface SeedStockMovementResult {
  id: string;
  packetId: string;
  before: string | null;
  after: string;
}

/** No transaction, auth, receipt, or replay boundary is opened here. */
export async function applyStockMovements(
  tx: Transaction,
  scope: SeedScope,
  command: SeedCommandContext,
  movements: readonly SeedStockMovementInput[],
): Promise<SeedStockMovementResult[]> {
  const state = seedTransactionState(tx);
  try {
    if (state.failed) throw new SeedError("Seed command failed. Please retry.");
    return await applyStockEffects(tx, scope, command, movements);
  } catch (error) {
    state.failed = true;
    throw error;
  }
}
async function applyStockEffects(
  tx: Transaction,
  scope: SeedScope,
  command: SeedCommandContext,
  movements: readonly SeedStockMovementInput[],
): Promise<SeedStockMovementResult[]> {
  assertSeedCommandContext(tx, scope, command);
  if (movements.length > 10_000) throw new SeedError("Too many stock movements");
  const uuid = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
  for (const input of movements) {
    if (
      !uuid.test(input.id) ||
      !uuid.test(input.packetId) ||
      (input.kind === "correction" && !uuid.test(input.correctsMovementId))
    )
      throw new SeedError("Invalid stock identifier");
  }
  const normalized = movements.map((input) =>
    input.kind === "correction"
      ? {
          ...input,
          id: input.id.toLowerCase(),
          packetId: input.packetId.toLowerCase(),
          correctsMovementId: input.correctsMovementId.toLowerCase(),
        }
      : {
          ...input,
          id: input.id.toLowerCase(),
          packetId: input.packetId.toLowerCase(),
        },
  );
  if (!normalized.length) return [];
  const packets = new Map<string, { lotId: string; unit: SeedStockUnit; balance: bigint | null }>();
  const rows = await tx
    .select()
    .from(s.seedPackets)
    .where(
      seedWhere(
        scope,
        s.seedPackets,
        inArray(s.seedPackets.id, [...new Set(normalized.map((input) => input.packetId))]),
      ),
    );
  for (const row of rows) {
    const unit = storedStockUnit(row.stockUnit);
    packets.set(row.id, {
      lotId: row.lotId,
      unit,
      balance: row.balance === null ? null : storedSeedAmount(row.balance, unit),
    });
  }
  const correctionIds = normalized.flatMap((input) =>
    input.kind === "correction" ? [input.correctsMovementId] : [],
  );
  const originals = new Map(
    (correctionIds.length
      ? await tx
          .select()
          .from(s.seedStockMovements)
          .where(
            seedWhere(
              scope,
              s.seedStockMovements,
              inArray(s.seedStockMovements.id, [...new Set(correctionIds)]),
            ),
          )
      : []
    ).map((row) => [row.id, row]),
  );
  const ids = new Set<string>();
  const prepared = [];
  for (const input of normalized) {
    if (ids.has(input.id)) throw new SeedError("Duplicate stock movement");
    ids.add(input.id);
    const reason = typeof input.reason === "string" ? input.reason.trim() : "";
    if (!reason || reason.length > 2000)
      throw new SeedError("A stock reason is required (at most 2000 characters)");
    const packet = packets.get(input.packetId);
    if (!packet) throw new SeedError("Seed record was not found");
    if (input.unit !== packet.unit) throw new SeedError("Stock unit does not match the packet");
    const before = packet.balance;
    let delta: bigint;
    if (input.kind === "correction") {
      if (before === null) throw new SeedError("Packet balance is unknown; record a receipt first");
      const original = originals.get(input.correctsMovementId);
      if (!original || original.packetId !== input.packetId)
        throw new SeedError("Seed record was not found");
      if (input.correction === "count_reset") {
        delta = parseSeedAmount(input.amount, packet.unit) - before;
      } else if (input.correction === "delta") {
        delta =
          typeof input.amount === "string" && input.amount.startsWith("-")
            ? -parseSeedAmount(input.amount.slice(1), packet.unit)
            : parseSeedAmount(input.amount, packet.unit);
        if (delta === 0n) throw new SeedError("Correction amount must be nonzero");
      } else throw new SeedError("Invalid stock correction");
    } else {
      if (input.kind !== "receipt" && input.kind !== "withdrawal")
        throw new SeedError("Invalid stock movement");
      const amount = parseSeedAmount(input.amount, packet.unit);
      if (input.kind === "withdrawal" && before === null)
        throw new SeedError("Packet balance is unknown; record a receipt first");
      if (input.kind === "withdrawal" && amount === 0n)
        throw new SeedError("Withdrawal amount must be positive");
      delta = input.kind === "withdrawal" ? -amount : amount;
    }
    const after = (before ?? 0n) + delta;
    if (after < 0n)
      throw new SeedError(
        `Insufficient stock. Available after earlier rows: ${formatSeedAmount(before ?? 0n, packet.unit)} ${packet.unit}`,
      );
    const result = {
      id: input.id,
      packetId: input.packetId,
      before: before === null ? null : formatSeedAmount(before, packet.unit),
      after: formatSeedAmount(after, packet.unit),
    };
    prepared.push({ input, reason, lotId: packet.lotId, delta, result });
    packet.balance = after;
  }
  for (let offset = 0; offset < prepared.length; offset += 250) {
    const chunk = prepared.slice(offset, offset + 250);
    await tx.insert(s.seedStockMovements).values(
      chunk.map(({ input, reason, delta, result }) => ({
        organizationId: scope.organizationId,
        collectionId: scope.collectionId,
        actorId: scope.actorId,
        id: input.id,
        packetId: input.packetId,
        commandId: command.commandId,
        kind: input.kind,
        unit: input.unit,
        delta:
          delta < 0n
            ? `-${formatSeedAmount(-delta, input.unit)}`
            : formatSeedAmount(delta, input.unit),
        before: result.before,
        after: result.after,
        reason,
        correctsMovementId: input.kind === "correction" ? input.correctsMovementId : null,
      })),
    );
    await tx.insert(s.seedEvents).values(
      chunk.map(({ input, reason, lotId }) => ({
        organizationId: scope.organizationId,
        collectionId: scope.collectionId,
        actorId: scope.actorId,
        id: input.id,
        lotId,
        packetId: input.packetId,
        kind:
          input.kind === "correction"
            ? input.correction === "count_reset"
              ? "stock_count_reset"
              : "stock_corrected"
            : input.kind === "receipt"
              ? "stock_received"
              : "stock_withdrawn",
        correctsId: input.kind === "correction" ? input.correctsMovementId : null,
        reason,
        payload: { movementId: input.id, commandId: command.commandId },
      })),
    );
  }
  for (const [id, packet] of packets) {
    await tx
      .update(s.seedPackets)
      .set({
        balance: packet.balance === null ? null : formatSeedAmount(packet.balance, packet.unit),
      })
      .where(seedWhere(scope, s.seedPackets, eq(s.seedPackets.id, id)));
  }
  return prepared.map(({ result }) => result);
}
