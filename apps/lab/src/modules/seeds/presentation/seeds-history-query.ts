import { queryOptions } from "@tanstack/react-query";

import { getSeedLotHistory } from "./seeds-history.functions.ts";
import type { SeedQueryScope } from "./seeds-query.ts";
export const seedLotHistoryQuery = (scope: SeedQueryScope, lotId: string) =>
  queryOptions({
    queryKey: [...scope, "history", lotId],
    queryFn: () => getSeedLotHistory({ data: { lotId } }),
    staleTime: 0,
    gcTime: 0,
    retry: false,
  });
