import { eq } from "drizzle-orm";
import { randomUUID } from "node:crypto";

import type { Database } from "../../../../../db/client.server.ts";
import * as s from "../../../../../db/schema.ts";
import { assignSeedCrossGenotypeInput } from "../../../core/models/genotype-assignment.ts";
import { SeedError } from "../../../core/models/seed-error.ts";
import { seedWhere } from "../../../infrastructure/repositories/seed-scope.server.ts";
import { crossGenotypeEligibility } from "../../services/genotype-assignment.server.ts";
import { createSeedGenotypeRecord } from "../../services/genotype-record.server.ts";
import type { SeedAuthorization } from "../../services/seed-authorization.server.ts";
import { runSeedCommand } from "../../services/seed-command.server.ts";
import { seedWrite } from "../../services/seed-store.server.ts";

export async function assignCrossGenotype(
  db: Database,
  authorize: SeedAuthorization,
  input: unknown,
) {
  const { requestId, ...payload } = assignSeedCrossGenotypeInput.parse(input);
  return seedWrite(db, authorize, (tx, scope) =>
    runSeedCommand(
      tx,
      scope,
      { requestId, kind: "lot_genotype_assigned", payload },
      async (command) => {
        const eligible = await crossGenotypeEligibility(tx, scope, payload.lotId);
        if (!eligible)
          throw new SeedError("Only an unassigned cross offspring lot can receive a genotype");
        const selection = payload.selection;
        const genotypeId = selection.kind === "new" ? randomUUID() : selection.genotypeId;
        if (selection.kind === "existing") {
          const [genotype] = await tx
            .select({ id: s.seedGenotypes.id })
            .from(s.seedGenotypes)
            .where(seedWhere(scope, s.seedGenotypes, eq(s.seedGenotypes.id, genotypeId)));
          if (!genotype) throw new SeedError("Seed record was not found");
        }
        const assignmentId = randomUUID();
        const createdGenotype = selection.kind === "new";
        return {
          result: { assignmentId, lotId: eligible.lotId, genotypeId },
          apply: async () => {
            if (selection.kind === "new")
              await createSeedGenotypeRecord(tx, scope, selection.genotype, genotypeId);
            const owner = {
              organizationId: scope.organizationId,
              collectionId: scope.collectionId,
              actorId: scope.actorId,
            };
            await tx.insert(s.seedEvents).values({
              ...owner,
              id: assignmentId,
              lotId: eligible.lotId,
              kind: "lot_genotype_assigned",
              payload: { assignmentId, genotypeId, createdGenotype },
            });
            await tx.insert(s.seedLotGenotypeAssignments).values({
              ...owner,
              id: assignmentId,
              commandId: command.commandId,
              crossId: eligible.crossId,
              lotId: eligible.lotId,
              genotypeId,
              createdGenotype,
            });
          },
        };
      },
    ),
  );
}
