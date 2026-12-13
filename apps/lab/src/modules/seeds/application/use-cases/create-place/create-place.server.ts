import { eq, isNull } from "drizzle-orm";
import { randomUUID } from "node:crypto";

import type { Database } from "../../../../../db/client.server.ts";
import * as s from "../../../../../db/schema.ts";
import { SeedError } from "../../../core/models/seed-error.ts";
import { createSeedPlaceSchema } from "../../../core/models/storage.ts";
import type { CreateSeedPlaceInput } from "../../../core/models/storage.ts";
import { seedWhere } from "../../../infrastructure/repositories/seed-scope.server.ts";
import type { SeedAuthorization } from "../../services/seed-authorization.server.ts";
import { runSeedCommand } from "../../services/seed-command.server.ts";
import { seedWrite } from "../../services/seed-store.server.ts";

export function createPlace(
  db: Database,
  authorize: SeedAuthorization,
  input: CreateSeedPlaceInput,
) {
  const data = createSeedPlaceSchema.parse(input);
  return seedWrite(db, authorize, (tx, scope) =>
    runSeedCommand(
      tx,
      scope,
      { requestId: data.requestId, kind: "place_create_v1", payload: data },
      async (command) => {
        if (data.kind === "room") {
          if (data.parentId !== null) throw new SeedError("A room cannot have a parent");
        } else {
          const expected = data.kind === "cabinet" ? "room" : "cabinet";
          const [parent] = data.parentId
            ? await tx
                .select()
                .from(s.seedPlaces)
                .where(seedWhere(scope, s.seedPlaces, eq(s.seedPlaces.id, data.parentId)))
            : [];
          if (!parent || parent.kind !== expected)
            throw new SeedError(`Choose a ${expected} in this collection`);
        }
        // Name uniqueness belongs to the exact parent, not the entire collection.
        const siblings = await tx
          .select()
          .from(s.seedPlaces)
          .where(
            seedWhere(
              scope,
              s.seedPlaces,
              data.parentId
                ? eq(s.seedPlaces.parentId, data.parentId)
                : isNull(s.seedPlaces.parentId),
            ),
          );
        if (siblings.some((place) => place.name === data.name))
          throw new SeedError("A storage place with this name already exists under that parent");
        const placeId = randomUUID(),
          eventId = randomUUID();
        return {
          result: { placeId },
          apply: async () => {
            await tx.insert(s.seedPlaces).values({
              ...scope,
              id: placeId,
              name: data.name,
              kind: data.kind,
              parentId: data.parentId,
            });
            await tx.insert(s.seedEvents).values({
              ...scope,
              id: eventId,
              kind: "place_created",
              payload: {
                placeId,
                parentId: data.parentId,
                kind: data.kind,
                commandId: command.commandId,
              },
            });
          },
        };
      },
    ),
  );
}
