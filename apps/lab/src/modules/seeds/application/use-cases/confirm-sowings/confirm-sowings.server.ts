import { and, eq } from "drizzle-orm";
import { randomUUID } from "node:crypto";

import type { Database } from "../../../../../db/client.server.ts";
import * as s from "../../../../../db/schema.ts";
import { SeedError } from "../../../core/models/seed-error.ts";
import { confirmSeedSowingsInput } from "../../../core/models/trials.ts";
import type { SeedStockUnit } from "../../../core/rules/seed-amount.ts";
import { trialStockUnit } from "../../../core/rules/trial-amount.ts";
import { seedTrialInput } from "../../../core/rules/trial-input.ts";
import { seedWhere } from "../../../infrastructure/repositories/seed-scope.server.ts";
import type { SeedAuthorization } from "../../services/seed-authorization.server.ts";
import { runSeedCommand } from "../../services/seed-command.server.ts";
import { seedWrite } from "../../services/seed-store.server.ts";
import { applySeedSowings } from "../../services/sowing-effects.server.ts";
import {
  findEffectiveSowing,
  requireSowingPacketRecord,
  requireTrial,
} from "../../services/trials.server.ts";

export function confirmSowings(db: Database, authorize: SeedAuthorization, raw: unknown) {
  return seedWrite(db, authorize, async (tx, scope) => {
    const { requestId, ...payload } = seedTrialInput(confirmSeedSowingsInput, raw);
    // Input order does not change the meaning or identity of a batch retry.
    payload.drafts.sort((a, b) => a.draftId.localeCompare(b.draftId));
    return runSeedCommand(
      tx,
      scope,
      { requestId, kind: "sowings_confirmed", payload },
      async (command) => {
        await requireTrial(tx, scope, payload.trialId);
        const facts: {
          draft: typeof s.seedSowingDrafts.$inferSelect;
          selected: typeof s.seedPackets.$inferSelect;
          stockUnit: SeedStockUnit;
          sowingId: string;
          movementId: string;
        }[] = [];
        for (const requested of payload.drafts) {
          const [row] = await tx
            .select({ draft: s.seedSowingDrafts })
            .from(s.seedSowingDrafts)
            .innerJoin(
              s.seedPlots,
              seedWhere(
                scope,
                s.seedPlots,
                and(
                  eq(s.seedPlots.id, s.seedSowingDrafts.plotId),
                  eq(s.seedPlots.trialId, payload.trialId),
                ),
              ),
            )
            .where(
              seedWhere(scope, s.seedSowingDrafts, eq(s.seedSowingDrafts.id, requested.draftId)),
            );
          if (!row || row.draft.version !== requested.version)
            throw new SeedError("A draft changed; reload the trial before confirming");
          if (await findEffectiveSowing(tx, scope, row.draft.plotId))
            throw new SeedError("This plot already has a confirmed sowing");
          const selected = await requireSowingPacketRecord(tx, scope, row.draft.packetId);
          const stockUnit = trialStockUnit(row.draft.stockUnit);
          if (selected.stockUnit !== stockUnit)
            throw new SeedError("The packet stock unit changed; reload the trial");
          facts.push({
            draft: row.draft,
            selected,
            stockUnit,
            sowingId: randomUUID(),
            movementId: randomUUID(),
          });
        }
        return {
          result: {
            sowingIds: facts.map((f) => f.sowingId),
            movementIds: facts.map((f) => f.movementId),
          },
          apply: () => applySeedSowings(tx, scope, command, payload.trialId, facts),
        };
      },
    );
  });
}
