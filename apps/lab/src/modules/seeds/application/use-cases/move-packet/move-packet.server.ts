import { eq } from "drizzle-orm";
import { randomUUID } from "node:crypto";

import type { Database } from "../../../../../db/client.server.ts";
import * as s from "../../../../../db/schema.ts";
import { SeedError } from "../../../core/models/seed-error.ts";
import { moveSeedPacketSchema } from "../../../core/models/storage.ts";
import type { MoveSeedPacketInput } from "../../../core/models/storage.ts";
import { seedWhere } from "../../../infrastructure/repositories/seed-scope.server.ts";
import type { SeedAuthorization } from "../../services/seed-authorization.server.ts";
import { runSeedCommand } from "../../services/seed-command.server.ts";
import { seedWrite } from "../../services/seed-store.server.ts";

export function movePacket(db: Database, authorize: SeedAuthorization, input: MoveSeedPacketInput) {
  const data = moveSeedPacketSchema.parse(input);
  return seedWrite(db, authorize, (tx, scope) =>
    runSeedCommand(
      tx,
      scope,
      { requestId: data.requestId, kind: "packet_move_v1", payload: data },
      async (command) => {
        const [packet] = await tx
          .select()
          .from(s.seedPackets)
          .where(seedWhere(scope, s.seedPackets, eq(s.seedPackets.id, data.packetId)));
        if (!packet) throw new SeedError("Seed record was not found");
        if (data.toPlaceId !== null) {
          const [place] = await tx
            .select()
            .from(s.seedPlaces)
            .where(seedWhere(scope, s.seedPlaces, eq(s.seedPlaces.id, data.toPlaceId)));
          if (!place) throw new SeedError("Storage place was not found");
        }
        if (packet.placeId === data.toPlaceId)
          throw new SeedError("Packet is already at this storage destination");
        const eventId = randomUUID();
        return {
          result: {
            packetId: packet.id,
            eventId,
            fromPlaceId: packet.placeId,
            toPlaceId: data.toPlaceId,
          },
          apply: async () => {
            await tx
              .update(s.seedPackets)
              .set({ placeId: data.toPlaceId })
              .where(seedWhere(scope, s.seedPackets, eq(s.seedPackets.id, packet.id)));
            await tx.insert(s.seedEvents).values({
              ...scope,
              id: eventId,
              lotId: packet.lotId,
              packetId: packet.id,
              kind: "packet_moved",
              reason: data.reason,
              payload: {
                fromPlaceId: packet.placeId,
                toPlaceId: data.toPlaceId,
                commandId: command.commandId,
              },
            });
          },
        };
      },
    ),
  );
}
