import { queryOptions } from "@tanstack/react-query";

import {
  getSeedLotGenealogy,
  getSeedParentLots,
  getSeedTrialHarvests,
} from "./seeds-harvest.functions.ts";
import { seedPageRead } from "./seeds-query.ts";
import type { SeedQueryScope } from "./seeds-query.ts";

const freshness = { staleTime: 0, gcTime: 0, retry: false } as const;
export const seedLotGenealogyQuery = (scope: SeedQueryScope, lotId: string) =>
  queryOptions({
    queryKey: [...scope, "genealogy", lotId],
    queryFn: () => seedPageRead(() => getSeedLotGenealogy({ data: { lotId } })),
    ...freshness,
  });
export const seedTrialHarvestsQuery = (scope: SeedQueryScope, trialId: string) =>
  queryOptions({
    queryKey: [...scope, "harvests", trialId],
    queryFn: () => seedPageRead(() => getSeedTrialHarvests({ data: { trialId } })),
    ...freshness,
  });
export const seedParentLotsQuery = (scope: SeedQueryScope) =>
  queryOptions({
    queryKey: [...scope, "parent-lots"],
    queryFn: () => seedPageRead(() => getSeedParentLots()),
    ...freshness,
  });
export type SeedTrialHarvest = Awaited<ReturnType<typeof getSeedTrialHarvests>>[number];
