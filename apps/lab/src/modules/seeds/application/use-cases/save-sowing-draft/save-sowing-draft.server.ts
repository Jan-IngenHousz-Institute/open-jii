import { and, eq } from "drizzle-orm";
import { randomUUID } from "node:crypto";

import type { Database } from "../../../../../db/client.server.ts";
import * as s from "../../../../../db/schema.ts";
import { SeedError } from "../../../core/models/seed-error.ts";
import { saveSeedDraftInput } from "../../../core/models/trials.ts";
import { formatSeedAmount, parseSeedAmount } from "../../../core/rules/seed-amount.ts";
import type { SeedStockUnit } from "../../../core/rules/seed-amount.ts";
import { seedTrialInput } from "../../../core/rules/trial-input.ts";
import { seedWhere } from "../../../infrastructure/repositories/seed-scope.server.ts";
import type { SeedAuthorization } from "../../services/seed-authorization.server.ts";
import { runSeedCommand } from "../../services/seed-command.server.ts";
import { seedWrite } from "../../services/seed-store.server.ts";
import {
  findEffectiveSowing,
  requireSowingPacketRecord,
  requireTrial,
  trialOwnerFields,
} from "../../services/trials.server.ts";

function positiveAmount(value: string, stockUnit: SeedStockUnit) {
  const parsed = parseSeedAmount(value, stockUnit);
  if (parsed <= 0n) throw new SeedError("The sowing amount must be greater than zero");
  return formatSeedAmount(parsed, stockUnit);
}

export function saveSowingDraft(db: Database, authorize: SeedAuthorization, raw: unknown) {
  return seedWrite(db, authorize, async (tx, scope) => {
    const { requestId, ...payload } = seedTrialInput(saveSeedDraftInput, raw);
    payload.amount = positiveAmount(payload.amount, payload.unit);
    return runSeedCommand(
      tx,
      scope,
      { requestId, kind: "sowing_draft_saved", payload },
      async () => {
        await requireTrial(tx, scope, payload.trialId);
        const selected = await requireSowingPacketRecord(tx, scope, payload.packetId);
        if (selected.stockUnit !== payload.unit)
          throw new SeedError("The packet stock unit changed; reload the trial");
        const [savedPlot] = await tx
          .select()
          .from(s.seedPlots)
          .where(
            seedWhere(
              scope,
              s.seedPlots,
              and(
                eq(s.seedPlots.trialId, payload.trialId),
                eq(s.seedPlots.identifier, payload.identifier),
              ),
            ),
          );
        if (savedPlot && savedPlot.replicate !== payload.replicate)
          throw new SeedError("The saved plot has a different replicate");
        const plotId = savedPlot?.id ?? randomUUID();
        if (await findEffectiveSowing(tx, scope, plotId))
          throw new SeedError("Cancel the existing sowing before sowing this plot again");
        const [old] = await tx
          .select()
          .from(s.seedSowingDrafts)
          .where(seedWhere(scope, s.seedSowingDrafts, eq(s.seedSowingDrafts.plotId, plotId)));
        if (
          payload.draftId
            ? !old || old.id !== payload.draftId || old.version !== payload.version
            : !!old || payload.version !== null
        )
          throw new SeedError("The draft changed; reload the trial");
        const draftId = old?.id ?? randomUUID();
        const version = randomUUID();
        return {
          result: { draftId, version, plotId },
          apply: async () => {
            if (!savedPlot)
              await tx.insert(s.seedPlots).values({
                ...trialOwnerFields(scope),
                id: plotId,
                trialId: payload.trialId,
                identifier: payload.identifier,
                replicate: payload.replicate,
              });
            const fields = {
              packetId: payload.packetId,
              amount: payload.amount,
              stockUnit: payload.unit,
              sownOn: payload.sownOn,
              version,
            };
            if (old)
              await tx
                .update(s.seedSowingDrafts)
                .set(fields)
                .where(seedWhere(scope, s.seedSowingDrafts, eq(s.seedSowingDrafts.id, old.id)));
            else
              await tx.insert(s.seedSowingDrafts).values({
                ...trialOwnerFields(scope),
                id: draftId,
                plotId,
                ...fields,
              });
            await tx.insert(s.seedEvents).values({
              ...trialOwnerFields(scope),
              kind: "sowing_draft_saved",
              lotId: selected.lotId,
              packetId: selected.id,
              payload: { trialId: payload.trialId, plotId, draftId },
            });
          },
        };
      },
    );
  });
}
