import { randomUUID } from "node:crypto";

import type { Transaction } from "../../../../../common/transaction.server.ts";
import type { Database } from "../../../../../db/client.server.ts";
import * as s from "../../../../../db/schema.ts";
import type { SeedScope } from "../../../core/models/seed-access.ts";
import { SeedError } from "../../../core/models/seed-error.ts";
import { seedDefaultThresholdsSchema } from "../../../core/models/status.ts";
import type { SeedDefaultThresholdsInput } from "../../../core/models/status.ts";
import { inputStockThreshold, storedStockThreshold } from "../../../core/rules/status-threshold.ts";
import { requireSeedManager } from "../../services/seed-authorization.server.ts";
import type { SeedAuthorization } from "../../services/seed-authorization.server.ts";
import { runSeedCommand } from "../../services/seed-command.server.ts";
import { seedWrite } from "../../services/seed-store.server.ts";
import { statusCollectionWhere } from "../../services/status.server.ts";

async function requireCollectionRecord(tx: Database | Transaction, scope: SeedScope) {
  const [row] = await tx.select().from(s.seedCollections).where(statusCollectionWhere(scope));
  if (!row) throw new SeedError("Seeds are unavailable");
  return row;
}

async function requireAdministrator(tx: Transaction, scope: SeedScope) {
  await requireSeedManager(tx, scope);
}

export async function setDefaultThresholds(
  db: Database,
  authorize: SeedAuthorization,
  input: SeedDefaultThresholdsInput,
) {
  const data = seedDefaultThresholdsSchema.parse(input);
  return seedWrite(db, authorize, async (tx, scope) => {
    await requireAdministrator(tx, scope);
    const grams = inputStockThreshold(data.grams, "grams"),
      seeds = inputStockThreshold(data.seeds, "seeds");
    return runSeedCommand(
      tx,
      scope,
      {
        requestId: data.requestId,
        kind: "collection_thresholds",
        payload: { grams, seeds, reason: data.reason },
      },
      async (command) => {
        const before = await requireCollectionRecord(tx, scope);
        const eventId = randomUUID();
        return {
          result: { eventId },
          apply: async () => {
            await tx
              .update(s.seedCollections)
              .set({ defaultLowGrams: grams, defaultLowSeeds: seeds })
              .where(statusCollectionWhere(scope));
            await tx.insert(s.seedEvents).values({
              id: eventId,
              organizationId: scope.organizationId,
              collectionId: scope.collectionId,
              actorId: scope.actorId,
              kind: "collection_thresholds_changed",
              reason: data.reason,
              payload: {
                commandId: command.commandId,
                before: {
                  grams: storedStockThreshold(before.defaultLowGrams, "grams"),
                  seeds: storedStockThreshold(before.defaultLowSeeds, "seeds"),
                },
                after: { grams, seeds },
              },
            });
          },
        };
      },
    );
  });
}
