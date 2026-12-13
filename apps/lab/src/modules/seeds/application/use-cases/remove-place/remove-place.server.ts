import { and, eq, or, sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";

import type { Database } from "../../../../../db/client.server.ts";
import * as s from "../../../../../db/schema.ts";
import { SeedError } from "../../../core/models/seed-error.ts";
import { removeSeedPlaceSchema } from "../../../core/models/storage.ts";
import type { RemoveSeedPlaceInput } from "../../../core/models/storage.ts";
import { seedWhere } from "../../../infrastructure/repositories/seed-scope.server.ts";
import type { SeedAuthorization } from "../../services/seed-authorization.server.ts";
import { runSeedCommand } from "../../services/seed-command.server.ts";
import { seedWrite } from "../../services/seed-store.server.ts";

export function removePlace(
  db: Database,
  authorize: SeedAuthorization,
  input: RemoveSeedPlaceInput,
) {
  const data = removeSeedPlaceSchema.parse(input);
  return seedWrite(db, authorize, (tx, scope) =>
    runSeedCommand(
      tx,
      scope,
      { requestId: data.requestId, kind: "place_remove_v1", payload: data },
      async (command) => {
        const [place] = await tx
          .select()
          .from(s.seedPlaces)
          .where(seedWhere(scope, s.seedPlaces, eq(s.seedPlaces.id, data.placeId)));
        if (!place) throw new SeedError("Storage place was not found");
        const [occupied] = await tx
          .select({ id: s.seedPackets.id })
          .from(s.seedPackets)
          .where(seedWhere(scope, s.seedPackets, eq(s.seedPackets.placeId, place.id)))
          .limit(1);
        if (occupied) throw new SeedError("This storage place still holds packets");
        const [child] = await tx
          .select({ id: s.seedPlaces.id })
          .from(s.seedPlaces)
          .where(seedWhere(scope, s.seedPlaces, eq(s.seedPlaces.parentId, place.id)))
          .limit(1);
        if (child) throw new SeedError("Remove child storage places first");
        const [history] = await tx
          .select({ id: s.seedEvents.id })
          .from(s.seedEvents)
          .where(
            seedWhere(
              scope,
              s.seedEvents,
              and(
                eq(s.seedEvents.kind, "packet_moved"),
                or(
                  sql`${s.seedEvents.payload}->>'fromPlaceId' = ${place.id}`,
                  sql`${s.seedEvents.payload}->>'toPlaceId' = ${place.id}`,
                ),
              ),
            ),
          )
          .limit(1);
        if (history)
          throw new SeedError("This storage place is kept for history and cannot be removed");
        const eventId = randomUUID();
        return {
          result: { placeId: place.id },
          apply: async () => {
            await tx
              .delete(s.seedPlaces)
              .where(seedWhere(scope, s.seedPlaces, eq(s.seedPlaces.id, place.id)));
            await tx.insert(s.seedEvents).values({
              ...scope,
              id: eventId,
              kind: "place_removed",
              payload: {
                placeId: place.id,
                commandId: command.commandId,
              },
            });
          },
        };
      },
    ),
  );
}
