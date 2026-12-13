import { eq } from "drizzle-orm";

import type { Transaction } from "../../../../common/transaction.server.ts";
import * as s from "../../../../db/schema.ts";
import type { SeedScope } from "../../core/models/seed-access.ts";
import { formatSeedAmount, parseSeedAmount } from "../../core/rules/seed-amount.ts";
import type { SeedStockUnit } from "../../core/rules/seed-amount.ts";
import { seedWhere } from "../../infrastructure/repositories/seed-scope.server.ts";
import type { SeedCommandContext } from "./seed-command.server.ts";
import { applyStockMovements } from "./seed-stock.server.ts";
export interface SeedSowingEffect {
  draft: { id?: string; plotId: string; amount: string; sownOn: string };
  selected: { id: string; lotId: string };
  stockUnit: SeedStockUnit;
  sowingId: string;
  movementId: string;
}
// One effect path for draft confirmation and CSV confirmation. The caller plans
// IDs and owns seedWrite + its one complete canonical receipt; never nest either.
export async function applySeedSowings(
  tx: Transaction,
  scope: SeedScope,
  command: SeedCommandContext,
  trialId: string,
  facts: readonly SeedSowingEffect[],
) {
  const owner = {
    organizationId: scope.organizationId,
    collectionId: scope.collectionId,
    actorId: scope.actorId,
  };
  await applyStockMovements(
    tx,
    scope,
    command,
    facts.map((f) => ({
      id: f.movementId,
      packetId: f.selected.id,
      unit: f.stockUnit,
      kind: "withdrawal" as const,
      amount: formatSeedAmount(parseSeedAmount(f.draft.amount, "grams"), f.stockUnit),
      reason: "Sowing confirmation",
    })),
  );
  for (const f of facts) {
    await tx.insert(s.seedSowings).values({
      ...owner,
      id: f.sowingId,
      plotId: f.draft.plotId,
      packetId: f.selected.id,
      commandId: command.commandId,
      amount: f.draft.amount,
      stockUnit: f.stockUnit,
      sownOn: f.draft.sownOn,
    });
    if (f.draft.id)
      await tx
        .delete(s.seedSowingDrafts)
        .where(seedWhere(scope, s.seedSowingDrafts, eq(s.seedSowingDrafts.id, f.draft.id)));
    await tx.insert(s.seedEvents).values({
      ...owner,
      kind: "sowing_confirmed",
      lotId: f.selected.lotId,
      packetId: f.selected.id,
      payload: {
        trialId,
        plotId: f.draft.plotId,
        sowingId: f.sowingId,
        movementId: f.movementId,
      },
    });
  }
}
