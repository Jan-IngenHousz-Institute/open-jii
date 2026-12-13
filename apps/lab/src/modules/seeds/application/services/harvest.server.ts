import { eq } from "drizzle-orm";
import { randomUUID } from "node:crypto";

import type { Transaction } from "../../../../common/transaction.server.ts";
import type { Database } from "../../../../db/client.server.ts";
import * as s from "../../../../db/schema.ts";
import type { SeedScope } from "../../core/models/seed-access.ts";
import { SeedError } from "../../core/models/seed-error.ts";
import type { SeedStockUnit } from "../../core/rules/seed-amount.ts";
import {
  allocateSeedRecordCode,
  newSeedLabelCode,
} from "../../infrastructure/repositories/seed-codes.repository.server.ts";
import { seedWhere } from "../../infrastructure/repositories/seed-scope.server.ts";
import { assertSeedParentAcyclic } from "./lot-ancestry.server.ts";
import { applyStockMovements } from "./seed-stock.server.ts";

const owner = (scope: SeedScope) => ({
  organizationId: scope.organizationId,
  collectionId: scope.collectionId,
  actorId: scope.actorId,
});

export async function requireHarvestLot(tx: Database | Transaction, scope: SeedScope, id: string) {
  const [row] = await tx
    .select({
      id: s.seedLots.id,
      code: s.seedLots.code,
      genotypeId: s.seedLots.genotypeId,
    })
    .from(s.seedLots)
    .where(seedWhere(scope, s.seedLots, eq(s.seedLots.id, id)));
  if (!row) throw new SeedError("Seed record was not found");
  return row;
}

interface Creation {
  kind: "harvest" | "cross";
  sourceSowingId: string | null;
  occurredOn: string;
  stockUnit: SeedStockUnit;
  amount: string | null;
  genotypeId: string | null;
  originTrial: string | null;
  originYear: number | null;
  originSite: string | null;
  originPlot: string | null;
  originReplicate: string | null;
  parents: { role: "sown" | "maternal" | "paternal"; lotId: string | null }[];
}

export async function planHarvestCreation(tx: Transaction, scope: SeedScope, data: Creation) {
  const harvestId = randomUUID();
  const lotId = randomUUID();
  const packetId = randomUUID();
  const movementId = data.amount === null ? null : randomUUID();
  const parents = data.parents.map((parent) => ({
    ...parent,
    id: randomUUID(),
  }));
  for (const parent of parents) await assertSeedParentAcyclic(tx, scope, lotId, parent.lotId);
  return {
    result: { harvestId, lotId, packetId, movementId },
    apply: async (command: Parameters<typeof applyStockMovements>[2]) => {
      const lotCode = await allocateSeedRecordCode(tx, scope, "lot");
      await tx.insert(s.seedLots).values({
        ...owner(scope),
        id: lotId,
        code: lotCode,
        genotypeId: data.genotypeId,
        originTrial: data.originTrial,
        originYear: data.originYear,
        originSite: data.originSite,
        originPlot: data.originPlot,
        originReplicate: data.originReplicate,
      });
      const packetCode = await allocateSeedRecordCode(tx, scope, "packet");
      let inserted = false;
      for (let attempt = 0; attempt < 8 && !inserted; attempt++) {
        inserted =
          (
            await tx
              .insert(s.seedPackets)
              .values({
                ...owner(scope),
                id: packetId,
                code: packetCode,
                labelCode: newSeedLabelCode(),
                lotId,
                stockUnit: data.stockUnit,
              })
              .onConflictDoNothing({ target: s.seedPackets.labelCode })
              .returning({ id: s.seedPackets.id })
          ).length === 1;
      }
      if (!inserted) throw new SeedError("Could not allocate a seed label. Please retry.");
      if (movementId !== null && data.amount !== null)
        await applyStockMovements(tx, scope, command, [
          {
            id: movementId,
            packetId,
            unit: data.stockUnit,
            kind: "receipt",
            amount: data.amount,
            reason: data.kind === "harvest" ? "Harvest opening amount" : "Cross opening amount",
          },
        ]);
      await tx.insert(s.seedHarvests).values({
        ...owner(scope),
        id: harvestId,
        commandId: command.commandId,
        kind: data.kind,
        sourceSowingId: data.sourceSowingId,
        lotId,
        packetId,
        movementId,
        occurredOn: data.occurredOn,
        amount: data.amount,
        stockUnit: data.stockUnit,
      });
      await tx.insert(s.seedLotParents).values(
        parents.map((parent) => ({
          ...owner(scope),
          id: parent.id,
          harvestId,
          childLotId: lotId,
          parentLotId: parent.lotId,
          role: parent.role,
        })),
      );
      await tx.insert(s.seedEvents).values({
        ...owner(scope),
        kind: data.kind === "harvest" ? "harvest_recorded" : "cross_recorded",
        lotId,
        packetId,
        payload: {
          harvestId,
          sourceSowingId: data.sourceSowingId,
          movementId,
          parentLotIds: parents.map((p) => p.lotId),
        },
      });
    },
  };
}
