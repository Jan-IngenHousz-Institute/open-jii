import { asc } from "drizzle-orm";

import type { Transaction } from "../../../../common/transaction.server.ts";
import * as s from "../../../../db/schema.ts";
import type { SeedScope } from "../../core/models/seed-access.ts";
import { SeedError } from "../../core/models/seed-error.ts";
import { seedWhere } from "../../infrastructure/repositories/seed-scope.server.ts";

export async function storagePlaces(tx: Transaction, scope: SeedScope) {
  const places = await tx
    .select({
      id: s.seedPlaces.id,
      name: s.seedPlaces.name,
      kind: s.seedPlaces.kind,
      parentId: s.seedPlaces.parentId,
    })
    .from(s.seedPlaces)
    .where(seedWhere(scope, s.seedPlaces))
    .orderBy(asc(s.seedPlaces.name), asc(s.seedPlaces.id));
  const byId = new Map(places.map((place) => [place.id, place]));
  function path(id: string, seen = new Set<string>()): string {
    const place = byId.get(id);
    if (!place || seen.has(id)) throw new SeedError("Storage hierarchy needs review");
    seen.add(id);
    return place.parentId ? `${path(place.parentId, seen)} / ${place.name}` : place.name;
  }
  return places.map((place) => ({ ...place, path: path(place.id) }));
}
