import { asc, eq, ilike, or, sql } from "drizzle-orm";

import type { Database } from "../../../../../db/client.server.ts";
import * as s from "../../../../../db/schema.ts";

const RESULTS_PER_GROUP = 5;

export async function searchEquipment(db: Database, query: string) {
  // Treat SQL wildcard characters as literal search text.
  const pattern = `%${query.replace(/[\\%_]/g, "\\$&")}%`;
  const [assets, people, locations, requests] = await Promise.all([
    db
      .select({
        assetTag: s.assets.assetTag,
        serialNumber: s.assets.serialNumber,
      })
      .from(s.assets)
      .where(or(ilike(s.assets.assetTag, pattern), ilike(s.assets.serialNumber, pattern)))
      .orderBy(asc(s.assets.assetTag))
      .limit(RESULTS_PER_GROUP),
    db
      .select({ id: s.people.id, name: s.people.name, email: s.people.email })
      .from(s.people)
      .where(or(ilike(s.people.name, pattern), ilike(s.people.email, pattern)))
      .orderBy(asc(s.people.name), asc(s.people.id))
      .limit(RESULTS_PER_GROUP),
    db
      .select({
        id: s.locations.id,
        name: s.locations.name,
        address: s.locations.address,
      })
      .from(s.locations)
      .where(or(ilike(s.locations.name, pattern), ilike(s.locations.address, pattern)))
      .orderBy(asc(s.locations.name), asc(s.locations.id))
      .limit(RESULTS_PER_GROUP),
    db
      .select({
        id: s.requests.id,
        requesterName: s.people.name,
        typeName: s.assetTypes.name,
        status: s.requests.status,
        quantity: s.requests.quantity,
        startsAt: s.requests.startsAt,
      })
      .from(s.requests)
      .innerJoin(s.people, eq(s.requests.requesterPersonId, s.people.id))
      .innerJoin(s.assetTypes, eq(s.requests.typeId, s.assetTypes.id))
      .where(
        or(
          ilike(s.people.name, pattern),
          ilike(s.assetTypes.name, pattern),
          ilike(s.requests.notes, pattern),
          ilike(sql`${s.requests.id}::text`, pattern),
        ),
      )
      .orderBy(asc(s.requests.startsAt), asc(s.requests.id))
      .limit(RESULTS_PER_GROUP),
  ]);
  return { assets, people, locations, requests };
}
