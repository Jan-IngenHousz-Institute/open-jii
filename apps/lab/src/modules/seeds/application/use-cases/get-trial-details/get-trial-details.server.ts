import { asc, desc, eq, inArray } from "drizzle-orm";

import type { Database } from "../../../../../db/client.server.ts";
import * as s from "../../../../../db/schema.ts";
import { storedTrialAmount } from "../../../core/rules/trial-amount.ts";
import { seedWhere } from "../../../infrastructure/repositories/seed-scope.server.ts";
import type { SeedAuthorization } from "../../services/seed-authorization.server.ts";
import { seedRead } from "../../services/seed-store.server.ts";
import { requireTrial } from "../../services/trials.server.ts";

export function getTrialDetails(db: Database, authorize: SeedAuthorization, trialId: string) {
  return seedRead(authorize, async (scope) => {
    const row = await requireTrial(db, scope, trialId);
    const plots = await db
      .select({
        id: s.seedPlots.id,
        identifier: s.seedPlots.identifier,
        replicate: s.seedPlots.replicate,
      })
      .from(s.seedPlots)
      .where(seedWhere(scope, s.seedPlots, eq(s.seedPlots.trialId, row.id)))
      .orderBy(asc(s.seedPlots.identifier));
    const plotIds = plots.map((p) => p.id);
    if (!plotIds.length) return { ...row, plots, drafts: [], sowings: [] };
    const drafts = await db
      .select({
        id: s.seedSowingDrafts.id,
        plotId: s.seedSowingDrafts.plotId,
        packetId: s.seedSowingDrafts.packetId,
        version: s.seedSowingDrafts.version,
        amount: s.seedSowingDrafts.amount,
        stockUnit: s.seedSowingDrafts.stockUnit,
        sownOn: s.seedSowingDrafts.sownOn,
      })
      .from(s.seedSowingDrafts)
      .where(seedWhere(scope, s.seedSowingDrafts, inArray(s.seedSowingDrafts.plotId, plotIds)));
    const sowings = await db
      .select({
        sowing: {
          id: s.seedSowings.id,
          plotId: s.seedSowings.plotId,
          packetId: s.seedSowings.packetId,
          amount: s.seedSowings.amount,
          stockUnit: s.seedSowings.stockUnit,
          sownOn: s.seedSowings.sownOn,
          createdAt: s.seedSowings.createdAt,
        },
        cancellation: {
          id: s.seedSowingCancellations.id,
          sowingId: s.seedSowingCancellations.sowingId,
          returnedAmount: s.seedSowingCancellations.returnedAmount,
          reason: s.seedSowingCancellations.reason,
          createdAt: s.seedSowingCancellations.createdAt,
        },
      })
      .from(s.seedSowings)
      .leftJoin(
        s.seedSowingCancellations,
        seedWhere(
          scope,
          s.seedSowingCancellations,
          eq(s.seedSowingCancellations.sowingId, s.seedSowings.id),
        ),
      )
      .where(seedWhere(scope, s.seedSowings, inArray(s.seedSowings.plotId, plotIds)))
      .orderBy(desc(s.seedSowings.createdAt));
    return {
      ...row,
      plots,
      drafts: drafts.map((draft) => ({
        ...draft,
        amount: storedTrialAmount(draft.amount, draft.stockUnit),
      })),
      sowings: sowings.map(({ sowing, cancellation }) => ({
        sowing: {
          ...sowing,
          amount: storedTrialAmount(sowing.amount, sowing.stockUnit),
        },
        cancellation: cancellation
          ? {
              ...cancellation,
              returnedAmount: storedTrialAmount(cancellation.returnedAmount, sowing.stockUnit),
            }
          : null,
      })),
    };
  });
}
