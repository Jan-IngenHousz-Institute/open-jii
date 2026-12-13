import { eq } from "drizzle-orm";
import { randomUUID } from "node:crypto";

import type { Database } from "../../../../../db/client.server.ts";
import * as s from "../../../../../db/schema.ts";
import { SeedError } from "../../../core/models/seed-error.ts";
import { seedLotLifecycleSchema } from "../../../core/models/status.ts";
import type { SeedLotLifecycleInput } from "../../../core/models/status.ts";
import { seedWhere } from "../../../infrastructure/repositories/seed-scope.server.ts";
import type { SeedAuthorization } from "../../services/seed-authorization.server.ts";
import { runSeedCommand } from "../../services/seed-command.server.ts";
import { seedWrite } from "../../services/seed-store.server.ts";

export async function setLotLifecycle(
  db: Database,
  authorize: SeedAuthorization,
  input: SeedLotLifecycleInput,
) {
  const data = seedLotLifecycleSchema.parse(input);
  return seedWrite(db, authorize, (tx, scope) =>
    runSeedCommand(
      tx,
      scope,
      {
        requestId: data.requestId,
        kind: "lot_lifecycle",
        payload: {
          lotId: data.lotId,
          lifecycle: data.lifecycle,
          reason: data.reason,
        },
      },
      async (command) => {
        const [lot] = await tx
          .select({ status: s.seedLots.status })
          .from(s.seedLots)
          .where(seedWhere(scope, s.seedLots, eq(s.seedLots.id, data.lotId)));
        if (!lot) throw new SeedError("Seed record was not found");
        const eventId = randomUUID();
        return {
          result: { lotId: data.lotId, eventId },
          apply: async () => {
            await tx
              .update(s.seedLots)
              .set({ status: data.lifecycle })
              .where(seedWhere(scope, s.seedLots, eq(s.seedLots.id, data.lotId)));
            await tx.insert(s.seedEvents).values({
              id: eventId,
              organizationId: scope.organizationId,
              collectionId: scope.collectionId,
              actorId: scope.actorId,
              lotId: data.lotId,
              kind: "lot_lifecycle_changed",
              reason: data.reason,
              payload: {
                commandId: command.commandId,
                before: lot.status,
                after: data.lifecycle,
              },
            });
          },
        };
      },
    ),
  );
}
