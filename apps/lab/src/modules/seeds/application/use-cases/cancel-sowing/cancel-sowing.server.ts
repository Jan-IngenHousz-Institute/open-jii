import { eq } from "drizzle-orm";
import { randomUUID } from "node:crypto";

import type { Database } from "../../../../../db/client.server.ts";
import * as s from "../../../../../db/schema.ts";
import { SeedError } from "../../../core/models/seed-error.ts";
import { trialNotFound } from "../../../core/models/trial-error.ts";
import { cancelSeedSowingInput } from "../../../core/models/trials.ts";
import { formatSeedAmount, parseSeedAmount } from "../../../core/rules/seed-amount.ts";
import { storedTrialAmount, trialStockUnit } from "../../../core/rules/trial-amount.ts";
import { seedTrialInput } from "../../../core/rules/trial-input.ts";
import { seedWhere } from "../../../infrastructure/repositories/seed-scope.server.ts";
import type { SeedAuthorization } from "../../services/seed-authorization.server.ts";
import { runSeedCommand } from "../../services/seed-command.server.ts";
import { applyStockMovements } from "../../services/seed-stock.server.ts";
import { seedWrite } from "../../services/seed-store.server.ts";
import { requireSowingPacketRecord, trialOwnerFields } from "../../services/trials.server.ts";

export function cancelSowing(db: Database, authorize: SeedAuthorization, raw: unknown) {
  return seedWrite(db, authorize, async (tx, scope) => {
    const { requestId, ...payload } = seedTrialInput(cancelSeedSowingInput, raw);
    return runSeedCommand(
      tx,
      scope,
      { requestId, kind: "sowing_cancelled", payload },
      async (command) => {
        const [sowing] = await tx
          .select()
          .from(s.seedSowings)
          .where(seedWhere(scope, s.seedSowings, eq(s.seedSowings.id, payload.sowingId)));
        if (!sowing) throw trialNotFound();
        const [cancelled] = await tx
          .select({ id: s.seedSowingCancellations.id })
          .from(s.seedSowingCancellations)
          .where(
            seedWhere(
              scope,
              s.seedSowingCancellations,
              eq(s.seedSowingCancellations.sowingId, sowing.id),
            ),
          );
        if (cancelled) throw new SeedError("The sowing was already cancelled; reload the trial");
        const stockUnit = trialStockUnit(sowing.stockUnit);
        const returned = parseSeedAmount(payload.returnedAmount, stockUnit);
        if (returned > parseSeedAmount(storedTrialAmount(sowing.amount, stockUnit), stockUnit))
          throw new SeedError("The returned amount cannot exceed the sowing amount");
        const returnedAmount = formatSeedAmount(returned, stockUnit);
        const selected = await requireSowingPacketRecord(tx, scope, sowing.packetId);
        const [plot] = await tx
          .select()
          .from(s.seedPlots)
          .where(seedWhere(scope, s.seedPlots, eq(s.seedPlots.id, sowing.plotId)));
        if (!plot) throw trialNotFound();
        const cancellationId = randomUUID();
        const movementId = returned > 0n ? randomUUID() : null;
        return {
          result: { cancellationId, sowingId: sowing.id, movementId },
          apply: async () => {
            if (movementId)
              await applyStockMovements(tx, scope, command, [
                {
                  id: movementId,
                  packetId: selected.id,
                  unit: stockUnit,
                  kind: "receipt",
                  amount: returnedAmount,
                  reason: payload.reason,
                },
              ]);
            await tx.insert(s.seedSowingCancellations).values({
              ...trialOwnerFields(scope),
              id: cancellationId,
              sowingId: sowing.id,
              commandId: command.commandId,
              returnedAmount,
              reason: payload.reason,
            });
            await tx.insert(s.seedEvents).values({
              ...trialOwnerFields(scope),
              kind: "sowing_cancelled",
              lotId: selected.lotId,
              packetId: selected.id,
              reason: payload.reason,
              payload: {
                trialId: plot.trialId,
                plotId: plot.id,
                sowingId: sowing.id,
                cancellationId,
                returnedAmount,
                movementId,
              },
            });
          },
        };
      },
    );
  });
}
