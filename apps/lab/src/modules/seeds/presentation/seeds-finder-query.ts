import { queryOptions } from "@tanstack/react-query";

import type { SeedFinderInput } from "../core/models/finder.ts";
import { getSeedLots } from "./seeds-finder.functions.ts";
import type { SeedQueryScope } from "./seeds-query.ts";

export const seedFinderQuery = (scope: SeedQueryScope, filters: SeedFinderInput) =>
  queryOptions({
    queryKey: [...scope, "finder", filters],
    queryFn: () => getSeedLots({ data: filters }),
    staleTime: 0,
    gcTime: 0,
    retry: false,
  });
export type SeedFinderResult = Awaited<ReturnType<typeof getSeedLots>>;
