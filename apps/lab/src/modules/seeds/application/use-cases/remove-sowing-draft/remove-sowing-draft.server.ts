import { and, eq } from "drizzle-orm";

import type { Database } from "../../../../../db/client.server.ts";
import * as s from "../../../../../db/schema.ts";
import { SeedError } from "../../../core/models/seed-error.ts";
import { removeSeedDraftInput } from "../../../core/models/trials.ts";
import { seedTrialInput } from "../../../core/rules/trial-input.ts";
import { seedWhere } from "../../../infrastructure/repositories/seed-scope.server.ts";
import type { SeedAuthorization } from "../../services/seed-authorization.server.ts";
import { runSeedCommand } from "../../services/seed-command.server.ts";
import { seedWrite } from "../../services/seed-store.server.ts";
import { requireSowingPacketRecord, trialOwnerFields } from "../../services/trials.server.ts";

export function removeSowingDraft(db: Database, authorize: SeedAuthorization, raw: unknown) {
  return seedWrite(db, authorize, async (tx, scope) => {
    const { requestId, ...payload } = seedTrialInput(removeSeedDraftInput, raw);
    return runSeedCommand(
      tx,
      scope,
      { requestId, kind: "sowing_draft_removed", payload },
      async () => {
        const [draft] = await tx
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
          .where(seedWhere(scope, s.seedSowingDrafts, eq(s.seedSowingDrafts.id, payload.draftId)));
        if (!draft || draft.draft.version !== payload.version)
          throw new SeedError("The draft changed; reload the trial");
        const selected = await requireSowingPacketRecord(tx, scope, draft.draft.packetId);
        return {
          result: { draftId: payload.draftId },
          apply: async () => {
            await tx
              .delete(s.seedSowingDrafts)
              .where(
                seedWhere(scope, s.seedSowingDrafts, eq(s.seedSowingDrafts.id, payload.draftId)),
              );
            await tx.insert(s.seedEvents).values({
              ...trialOwnerFields(scope),
              kind: "sowing_draft_removed",
              lotId: selected.lotId,
              packetId: selected.id,
              payload: {
                trialId: payload.trialId,
                plotId: draft.draft.plotId,
                draftId: payload.draftId,
              },
            });
          },
        };
      },
    );
  });
}
