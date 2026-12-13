import { and, desc, eq } from "drizzle-orm";

import type { Database } from "../../../../../db/client.server.ts";
import * as s from "../../../../../db/schema.ts";
import { trialNotFound } from "../../../core/models/trial-error.ts";
import { seedWhere } from "../../../infrastructure/repositories/seed-scope.server.ts";
import type { SeedAuthorization } from "../../services/seed-authorization.server.ts";
import { seedRead } from "../../services/seed-store.server.ts";

export function listLotTrials(db: Database, authorize: SeedAuthorization, lotId: string) {
  return seedRead(authorize, async (scope) => {
    const [lot] = await db
      .select({ id: s.seedLots.id })
      .from(s.seedLots)
      .where(seedWhere(scope, s.seedLots, eq(s.seedLots.id, lotId)));
    if (!lot) throw trialNotFound();
    return db
      .select({
        trialId: s.seedTrials.id,
        code: s.seedTrials.code,
        name: s.seedTrials.name,
        season: s.seedTrials.season,
        plot: s.seedPlots.identifier,
        replicate: s.seedPlots.replicate,
        sowingId: s.seedSowings.id,
        sownOn: s.seedSowings.sownOn,
        cancelled: s.seedSowingCancellations.id,
      })
      .from(s.seedSowings)
      .innerJoin(
        s.seedPackets,
        seedWhere(
          scope,
          s.seedPackets,
          and(eq(s.seedPackets.id, s.seedSowings.packetId), eq(s.seedPackets.lotId, lotId)),
        ),
      )
      .innerJoin(
        s.seedPlots,
        seedWhere(scope, s.seedPlots, eq(s.seedPlots.id, s.seedSowings.plotId)),
      )
      .innerJoin(
        s.seedTrials,
        seedWhere(scope, s.seedTrials, eq(s.seedTrials.id, s.seedPlots.trialId)),
      )
      .leftJoin(
        s.seedSowingCancellations,
        seedWhere(
          scope,
          s.seedSowingCancellations,
          eq(s.seedSowingCancellations.sowingId, s.seedSowings.id),
        ),
      )
      .where(seedWhere(scope, s.seedSowings))
      .orderBy(desc(s.seedSowings.createdAt));
  });
}
