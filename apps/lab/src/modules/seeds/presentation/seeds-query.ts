import { queryOptions } from "@tanstack/react-query";
import { notFound, redirect } from "@tanstack/react-router";

import {
  getSeedGenotype,
  getSeedGenotypes,
  getSeedLot,
  getSeedOverview,
} from "./seeds-registration.functions.ts";
export type SeedQueryScope = readonly ["seeds", string, string];
export function seedQueryScope(userId: string, collectionCacheKey: string): SeedQueryScope {
  return ["seeds", userId, collectionCacheKey];
}
export async function seedPageRead<T>(read: () => Promise<T>): Promise<T> {
  try {
    return await read();
  } catch (error) {
    if (error instanceof Error && error.message === "Seed record was not found")
      throw notFound({ routeId: "/_protected/seeds" });
    if (error instanceof Error && error.message === "Unauthorized")
      throw redirect({
        to: "/login",
        search: { redirect: "/seeds", error: "" },
      });
    throw error;
  }
}
const freshness = { staleTime: 0, gcTime: 0, retry: false } as const;
export const seedOverviewQuery = (scope: SeedQueryScope) =>
  queryOptions({
    queryKey: [...scope, "overview"],
    queryFn: () => seedPageRead(() => getSeedOverview()),
    ...freshness,
  });
export const seedGenotypeQuery = (scope: SeedQueryScope, code: string) =>
  queryOptions({
    queryKey: [...scope, "genotype", code],
    queryFn: () => seedPageRead(() => getSeedGenotype({ data: { code } })),
    ...freshness,
  });
export const seedLotQuery = (scope: SeedQueryScope, code: string) =>
  queryOptions({
    queryKey: [...scope, "lot", code],
    queryFn: () => seedPageRead(() => getSeedLot({ data: { code } })),
    ...freshness,
  });
export type SeedOverview = Awaited<ReturnType<typeof getSeedOverview>>;
export type SeedGenotypeDetails = Awaited<ReturnType<typeof getSeedGenotype>>;
export type SeedLotDetails = Awaited<ReturnType<typeof getSeedLot>>;

export const seedGenotypesQuery = (scope: SeedQueryScope) =>
  queryOptions({
    queryKey: [...scope, "genotypes"],
    queryFn: () => seedPageRead(() => getSeedGenotypes()),
    ...freshness,
  });
