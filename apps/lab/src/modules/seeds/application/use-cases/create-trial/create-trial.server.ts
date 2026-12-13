import { eq } from "drizzle-orm";
import { randomUUID } from "node:crypto";

import type { Database } from "../../../../../db/client.server.ts";
import * as s from "../../../../../db/schema.ts";
import { createSeedTrialInput } from "../../../core/models/trials.ts";
import { seedTrialInput } from "../../../core/rules/trial-input.ts";
import { allocateSeedCode } from "../../../infrastructure/repositories/seed-codes.repository.server.ts";
import { seedWhere } from "../../../infrastructure/repositories/seed-scope.server.ts";
import type { SeedAuthorization } from "../../services/seed-authorization.server.ts";
import { runSeedCommand } from "../../services/seed-command.server.ts";
import { seedWrite } from "../../services/seed-store.server.ts";
import { trialOwnerFields } from "../../services/trials.server.ts";

export function createTrial(db: Database, authorize: SeedAuthorization, raw: unknown) {
  return seedWrite(db, authorize, async (tx, scope) => {
    const { requestId, ...payload } = seedTrialInput(createSeedTrialInput, raw);
    return runSeedCommand(tx, scope, { requestId, kind: "trial_created", payload }, async () => {
      const trialId = randomUUID();
      return {
        result: { trialId },
        apply: async () => {
          const code = await allocateSeedCode(tx, scope, {
            kind: "trial",
            prefix: "T",
            exists: async (candidate) =>
              !!(
                await tx
                  .select({ id: s.seedTrials.id })
                  .from(s.seedTrials)
                  .where(seedWhere(scope, s.seedTrials, eq(s.seedTrials.code, candidate)))
              )[0],
          });
          await tx.insert(s.seedTrials).values({
            ...trialOwnerFields(scope),
            id: trialId,
            code,
            ...payload,
          });
          await tx.insert(s.seedEvents).values({
            ...trialOwnerFields(scope),
            kind: "trial_created",
            payload: { trialId },
          });
        },
      };
    });
  });
}
