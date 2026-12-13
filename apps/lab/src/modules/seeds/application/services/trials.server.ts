import { and, eq, isNull } from "drizzle-orm";

import type { Transaction } from "../../../../common/transaction.server.ts";
import type { Database } from "../../../../db/client.server.ts";
import * as s from "../../../../db/schema.ts";
import type { SeedScope } from "../../core/models/seed-access.ts";
import { trialNotFound } from "../../core/models/trial-error.ts";
import { seedWhere } from "../../infrastructure/repositories/seed-scope.server.ts";
import { trialFields } from "../../infrastructure/repositories/trial-projections.server.ts";

export const trialOwnerFields = (scope: SeedScope) => ({
  organizationId: scope.organizationId,
  collectionId: scope.collectionId,
  actorId: scope.actorId,
});

export async function requireTrial(tx: Database | Transaction, scope: SeedScope, trialId: string) {
  const [row] = await tx
    .select(trialFields)
    .from(s.seedTrials)
    .where(seedWhere(scope, s.seedTrials, eq(s.seedTrials.id, trialId)));
  if (!row) throw trialNotFound();
  return row;
}

export async function requireSowingPacketRecord(
  tx: Database | Transaction,
  scope: SeedScope,
  packetId: string,
) {
  const [row] = await tx
    .select()
    .from(s.seedPackets)
    .where(seedWhere(scope, s.seedPackets, eq(s.seedPackets.id, packetId)));
  if (!row) throw trialNotFound();
  return row;
}

export async function findEffectiveSowing(tx: Transaction, scope: SeedScope, plotId: string) {
  const [row] = await tx
    .select({ id: s.seedSowings.id })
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
        and(eq(s.seedSowings.plotId, plotId), isNull(s.seedSowingCancellations.id)),
      ),
    );
  return row;
}
