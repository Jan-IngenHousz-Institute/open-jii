import { eq } from "drizzle-orm";

import type { Database } from "../../../../../db/client.server.ts";
import * as s from "../../../../../db/schema.ts";
import { updateSeedTrialInput } from "../../../core/models/trials.ts";
import { seedTrialInput } from "../../../core/rules/trial-input.ts";
import { seedWhere } from "../../../infrastructure/repositories/seed-scope.server.ts";
import type { SeedAuthorization } from "../../services/seed-authorization.server.ts";
import { runSeedCommand } from "../../services/seed-command.server.ts";
import { seedWrite } from "../../services/seed-store.server.ts";
import { requireTrial, trialOwnerFields } from "../../services/trials.server.ts";

export function updateTrial(db: Database, authorize: SeedAuthorization, raw: unknown) {
  return seedWrite(db, authorize, async (tx, scope) => {
    const { requestId, ...payload } = seedTrialInput(updateSeedTrialInput, raw);
    return runSeedCommand(tx, scope, { requestId, kind: "trial_updated", payload }, async () => {
      const previous = await requireTrial(tx, scope, payload.trialId);
      const changedFields = (["name", "season", "site", "experimentReference"] as const).filter(
        (field) => previous[field] !== payload[field],
      );
      return {
        result: { trialId: payload.trialId },
        apply: async () => {
          const { trialId, ...fields } = payload;
          await tx
            .update(s.seedTrials)
            .set(fields)
            .where(seedWhere(scope, s.seedTrials, eq(s.seedTrials.id, trialId)));
          await tx.insert(s.seedEvents).values({
            ...trialOwnerFields(scope),
            kind: "trial_updated",
            payload: { trialId, changedFields },
          });
        },
      };
    });
  });
}
