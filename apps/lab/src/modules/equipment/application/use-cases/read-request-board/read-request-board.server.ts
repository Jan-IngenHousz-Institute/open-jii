import { eq } from "drizzle-orm";

import type { Database } from "../../../../../db/client.server.ts";
import * as s from "../../../../../db/schema.ts";
import { deliveredRoots } from "../../services/request-delivery.server.ts";
export async function readRequestBoard(db: Database, now = new Date()) {
  const [requests, reservations] = await Promise.all([
    db.select().from(s.requests).orderBy(s.requests.startsAt),
    db
      .select({
        reservation: s.allocations,
        tag: s.assets.assetTag,
        typeId: s.assets.typeId,
        holder: s.people.name,
        location: s.locations.name,
      })
      .from(s.allocations)
      .innerJoin(s.assets, eq(s.allocations.assetId, s.assets.id))
      .innerJoin(s.people, eq(s.allocations.personId, s.people.id))
      .innerJoin(s.locations, eq(s.allocations.locationId, s.locations.id))
      .where(eq(s.allocations.status, "planned"))
      .orderBy(s.allocations.startsAt),
  ]);
  return {
    requests: await Promise.all(
      requests.map(async (request) => {
        const delivered = (await deliveredRoots(db, request)).size;
        return {
          ...request,
          delivered,
          remaining: Math.max(0, request.quantity - delivered),
          startingSoon:
            ["requested", "approved"].includes(request.status) &&
            delivered < request.quantity &&
            request.endsAt > now &&
            request.startsAt.getTime() <= now.getTime() + 3 * 86400000,
        };
      }),
    ),
    reservations,
  };
}
export type RequestBoard = Awaited<ReturnType<typeof readRequestBoard>>;
