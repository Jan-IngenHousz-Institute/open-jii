import { and, desc, eq, inArray, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";

import type { Transaction } from "../../../../common/transaction.server.ts";
import type { Database } from "../../../../db/client.server.ts";
import * as s from "../../../../db/schema.ts";
import type { SeedScope } from "../../core/models/seed-access.ts";
import { browserObservationColumns } from "../../infrastructure/repositories/observation-projections.server.ts";
import { seedWhere } from "../../infrastructure/repositories/seed-scope.server.ts";

export function readObservationRows(db: Database | Transaction, scope: SeedScope, predicate: SQL) {
  return db
    .select(browserObservationColumns)
    .from(s.seedObservations)
    .innerJoin(
      s.seedObservationTypeVersions,
      and(
        eq(s.seedObservationTypeVersions.organizationId, s.seedObservations.organizationId),
        eq(s.seedObservationTypeVersions.collectionId, s.seedObservations.collectionId),
        eq(s.seedObservationTypeVersions.id, s.seedObservations.definitionVersionId),
      ),
    )
    .innerJoin(s.user, eq(s.user.id, s.seedObservations.actorId))
    .where(seedWhere(scope, s.seedObservations, predicate))
    .orderBy(desc(s.seedObservations.observedDate), desc(s.seedObservations.sequence));
}

export async function readObservationSowingTargets(
  db: Database | Transaction,
  scope: SeedScope,
  sowingIds: string[],
) {
  return db
    .select({
      sowingId: s.seedSowings.id,
      plotId: s.seedPlots.id,
      identifier: s.seedPlots.identifier,
      replicate: s.seedPlots.replicate,
      trialId: s.seedTrials.id,
      trialCode: s.seedTrials.code,
      sownOn: s.seedSowings.sownOn,
      cancelled: sql<boolean>`${s.seedSowingCancellations.id} is not null`,
    })
    .from(s.seedSowings)
    .innerJoin(
      s.seedPlots,
      and(
        eq(s.seedPlots.organizationId, s.seedSowings.organizationId),
        eq(s.seedPlots.collectionId, s.seedSowings.collectionId),
        eq(s.seedPlots.id, s.seedSowings.plotId),
      ),
    )
    .innerJoin(
      s.seedTrials,
      and(
        eq(s.seedTrials.organizationId, s.seedPlots.organizationId),
        eq(s.seedTrials.collectionId, s.seedPlots.collectionId),
        eq(s.seedTrials.id, s.seedPlots.trialId),
      ),
    )
    .leftJoin(
      s.seedSowingCancellations,
      and(
        eq(s.seedSowingCancellations.organizationId, s.seedSowings.organizationId),
        eq(s.seedSowingCancellations.collectionId, s.seedSowings.collectionId),
        eq(s.seedSowingCancellations.sowingId, s.seedSowings.id),
      ),
    )
    .where(seedWhere(scope, s.seedSowings, inArray(s.seedSowings.id, sowingIds)));
}
