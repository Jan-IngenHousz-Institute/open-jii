import { and, asc, desc, eq, exists, ilike, inArray, or, sql } from "drizzle-orm";

import type { Transaction } from "../../../../common/transaction.server.ts";
import * as s from "../../../../db/schema.ts";
import { SEED_FINDER_LIMIT, SEED_FINDER_OVERFLOW } from "../../core/models/finder.ts";
import type { SeedFinderInput } from "../../core/models/finder.ts";
import type { SeedScope } from "../../core/models/seed-access.ts";
import { SeedError } from "../../core/models/seed-error.ts";
import { observationCompatibilityKey } from "../../core/rules/observation-compatibility.ts";
import { seedWhere } from "../../infrastructure/repositories/seed-scope.server.ts";
import { currentObservationPredicate } from "./observation-filter.server.ts";
import { readSeedStatuses } from "./status.server.ts";

function contains(value: string) {
  return `%${value.replace(/[\\%_]/g, "\\$&")}%`;
}

// List and export use this same predicate and scoped reader. Storage matches
// an exact place on any packet; it does not change which packets count as stock.
export function seedFinderPredicate(scope: SeedScope, input: SeedFinderInput) {
  const pattern = input.q === undefined ? undefined : contains(input.q);
  return seedWhere(
    scope,
    s.seedLots,
    and(
      input.lifecycle ? eq(s.seedLots.status, input.lifecycle) : undefined,
      input.observation ? currentObservationPredicate(scope, input.observation) : undefined,
      pattern === undefined
        ? undefined
        : or(
            ilike(s.seedLots.code, pattern),
            ilike(s.seedLots.originPlot, pattern),
            ilike(s.seedGenotypes.name, pattern),
            sql`exists (select 1 from unnest(${s.seedGenotypes.aliases}) as alias(value) where alias.value ilike ${pattern})`,
          ),
      input.genotype === undefined ? undefined : eq(s.seedLots.genotypeId, input.genotype),
      input.trial === undefined ? undefined : eq(s.seedLots.originTrial, input.trial),
      input.year === undefined ? undefined : eq(s.seedLots.originYear, input.year),
      input.site === undefined ? undefined : eq(s.seedLots.originSite, input.site),
      input.place === undefined
        ? undefined
        : exists(
            sql`(select 1 from ${s.seedPackets} where ${seedWhere(
              scope,
              s.seedPackets,
              and(eq(s.seedPackets.lotId, s.seedLots.id), eq(s.seedPackets.placeId, input.place)),
            )})`,
          ),
    ),
  );
}

export async function readLotFinder(tx: Transaction, scope: SeedScope, input: SeedFinderInput) {
  const statuses = new Map((await readSeedStatuses(tx, scope)).map((row) => [row.id, row]));
  // Apply the shared exact stock projection before the SQL overflow sentinel.
  // One JSON parameter avoids PostgreSQL's bind limit for a large collection.
  const stockIds =
    input.stock && input.stock !== "all"
      ? [...statuses.values()].filter((row) => row.attention === input.stock).map((row) => row.id)
      : undefined;
  const lots = await tx
    .select({
      id: s.seedLots.id,
      code: s.seedLots.code,
      genotype: {
        id: s.seedGenotypes.id,
        code: s.seedGenotypes.code,
        name: s.seedGenotypes.name,
        aliases: s.seedGenotypes.aliases,
      },
      originTrial: s.seedLots.originTrial,
      originYear: s.seedLots.originYear,
      originSite: s.seedLots.originSite,
      originPlot: s.seedLots.originPlot,
      originReplicate: s.seedLots.originReplicate,
      lifecycle: s.seedLots.status,
    })
    .from(s.seedLots)
    .leftJoin(
      s.seedGenotypes,
      seedWhere(scope, s.seedGenotypes, eq(s.seedGenotypes.id, s.seedLots.genotypeId)),
    )
    .where(
      and(
        seedFinderPredicate(scope, input),
        stockIds === undefined
          ? undefined
          : sql`${s.seedLots.id} in (select value::uuid from jsonb_array_elements_text(${JSON.stringify(stockIds)}::jsonb))`,
      ),
    )
    .orderBy(asc(s.seedLots.code))
    .limit(SEED_FINDER_LIMIT + 1);
  if (lots.length > SEED_FINDER_LIMIT) throw new SeedError(SEED_FINDER_OVERFLOW);
  const versions = await tx
    .select({
      typeId: s.seedObservationTypeVersions.typeId,
      name: s.seedObservationTypeVersions.name,
      valueKind: s.seedObservationTypeVersions.valueKind,
      unit: s.seedObservationTypeVersions.unit,
    })
    .from(s.seedObservationTypeVersions)
    .where(
      seedWhere(
        scope,
        s.seedObservationTypeVersions,
        inArray(s.seedObservationTypeVersions.valueKind, ["number", "germination"]),
      ),
    )
    .orderBy(desc(s.seedObservationTypeVersions.version), asc(s.seedObservationTypeVersions.name));
  const observations = new Map<
    string,
    {
      typeId: string;
      compatibilityKey: string;
      name: string;
      unit: string | null;
    }
  >();
  for (const version of versions) {
    const compatibilityKey = observationCompatibilityKey({
      valueKind: version.valueKind,
      unit: version.unit,
    });
    const key = JSON.stringify([version.typeId, compatibilityKey]);
    if (!observations.has(key))
      observations.set(key, {
        typeId: version.typeId,
        compatibilityKey,
        name: version.name,
        unit: version.unit,
      });
  }

  const places = await tx
    .select({
      id: s.seedPlaces.id,
      name: s.seedPlaces.name,
      parentId: s.seedPlaces.parentId,
      kind: s.seedPlaces.kind,
    })
    .from(s.seedPlaces)
    .where(seedWhere(scope, s.seedPlaces))
    .orderBy(asc(s.seedPlaces.name));
  const byPlace = new Map(places.map((place) => [place.id, place]));
  function placeName(id: string | null) {
    if (id === null) return "Not stored";
    const names: string[] = [],
      seen = new Set<string>();
    let current = byPlace.get(id);
    while (current && !seen.has(current.id)) {
      seen.add(current.id);
      names.unshift(current.name);
      current = current.parentId === null ? undefined : byPlace.get(current.parentId);
    }
    return names.length ? names.join(" / ") : "Place unavailable";
  }
  const packets = lots.length
    ? await tx
        .select({
          lotId: s.seedPackets.lotId,
          placeId: s.seedPackets.placeId,
        })
        .from(s.seedPackets)
        .where(
          seedWhere(
            scope,
            s.seedPackets,
            inArray(
              s.seedPackets.lotId,
              lots.map((lot) => lot.id),
            ),
          ),
        )
    : [];
  const origins = await tx
    .select({
      trial: s.seedLots.originTrial,
      year: s.seedLots.originYear,
      site: s.seedLots.originSite,
    })
    .from(s.seedLots)
    .where(seedWhere(scope, s.seedLots));
  const storage = new Map<string, Set<string>>();
  for (const packet of packets) {
    const names = storage.get(packet.lotId) ?? new Set<string>();
    names.add(placeName(packet.placeId));
    storage.set(packet.lotId, names);
  }
  return {
    lots: lots.map((lot) => ({
      ...lot,
      stock: statuses.get(lot.id)?.attention ?? "unknown",
      balance: statuses.get(lot.id)?.balance ?? null,
      stockUnit: statuses.get(lot.id)?.unit ?? null,
      storage: [...(storage.get(lot.id) ?? [])].sort(),
    })),
    options: {
      observations: [...observations.values()].sort(
        (a, b) => a.name.localeCompare(b.name) || String(a.unit).localeCompare(String(b.unit)),
      ),
      trials: [
        ...new Set(origins.flatMap((row) => (row.trial === null ? [] : [row.trial]))),
      ].sort(),
      years: [...new Set(origins.flatMap((row) => (row.year === null ? [] : [row.year])))].sort(
        (a, b) => b - a,
      ),
      sites: [...new Set(origins.flatMap((row) => (row.site === null ? [] : [row.site])))].sort(),
      places: places.map((place) => ({
        id: place.id,
        name: placeName(place.id),
      })),
    },
  };
}
