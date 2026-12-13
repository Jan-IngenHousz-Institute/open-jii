import { queryOptions } from "@tanstack/react-query";

import type { SeedStockFilter } from "../core/models/status.ts";
import { seedPageRead } from "./seeds-query.ts";
import type { SeedQueryScope } from "./seeds-query.ts";
import {
  getSeedLotStatus,
  getSeedLotStatuses,
  getSeedStatusSettings,
} from "./seeds-status.functions.ts";

const freshness = {
  staleTime: 0,
  gcTime: 0,
  retry: false,
  refetchOnWindowFocus: false,
} as const;
export const seedStatusSettingsQuery = (scope: SeedQueryScope) =>
  queryOptions({
    queryKey: [...scope, "status-settings"],
    queryFn: () => seedPageRead(() => getSeedStatusSettings()),
    ...freshness,
  });
export const seedLotStatusesQuery = (scope: SeedQueryScope, filter: SeedStockFilter = "all") =>
  queryOptions({
    queryKey: [...scope, "lot-statuses", filter],
    queryFn: () => seedPageRead(() => getSeedLotStatuses({ data: { filter } })),
    ...freshness,
  });
export const seedLotStatusQuery = (scope: SeedQueryScope, lotId: string) =>
  queryOptions({
    queryKey: [...scope, "lot-status", lotId],
    queryFn: () => seedPageRead(() => getSeedLotStatus({ data: { lotId } })),
    ...freshness,
  });
export type SeedLotStatus = Awaited<ReturnType<typeof getSeedLotStatus>>;
