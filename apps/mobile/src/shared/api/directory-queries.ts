import type { InfiniteData, QueryKey } from "@tanstack/react-query";
import { lists } from "~/shared/api/list-queries";

import type { ExperimentListResponse } from "@repo/api/domains/experiment/experiment.schema";
import { DEFAULT_PAGE_SIZE, isPaginatedList, listItems } from "@repo/api/shared/listing";
import type { ResourceScope } from "@repo/api/shared/listing";

// A forced sign-out can leave the QueryClient alive. Keep invalidation by
// procedure prefix, but never show another account's rows during a refetch.
function directoryOptions(principal: string | undefined, key: QueryKey, enabled = true) {
  return {
    queryKey: [...key, { principal }],
    enabled: enabled && !!principal,
    meta: { suppressToast: true, principal },
    networkMode: "offlineFirst",
    refetchOnMount: true,
    refetchOnWindowFocus: true,
    placeholderData: <T>(previous: T, query?: { meta?: Record<string, unknown> }) =>
      principal && query?.meta?.principal === principal ? previous : undefined,
  } as const;
}

function experimentResults({ pages }: InfiniteData<ExperimentListResponse>) {
  const rows = pages.flatMap(listItems);
  const last = pages.at(-1);
  return { rows, count: last && isPaginatedList(last) ? last.totalCount : rows.length };
}

export function experimentDirectoryQuery(principal: string | undefined, search?: string) {
  const list = lists.experiments.listExperiments;
  const pages = {
    input: (page: number) => ({ scope: "all" as const, search, page, pageSize: DEFAULT_PAGE_SIZE }),
    initialPageParam: 1,
  };
  return list.infiniteOptions({
    ...pages,
    ...directoryOptions(principal, list.infiniteKey(pages)),
    getNextPageParam: (last) =>
      isPaginatedList(last) && last.page < last.totalPages ? last.page + 1 : undefined,
    gcTime: 5 * 60 * 1000,
    select: experimentResults,
  });
}

export function organizationDirectoryQuery(
  principal: string | undefined,
  {
    scope = "all",
    search,
    enabled = true,
  }: { scope?: ResourceScope; search?: string; enabled?: boolean } = {},
) {
  const list = lists.organizations.listOrganizations;
  const input = { scope, search };
  return list.queryOptions({
    ...directoryOptions(principal, list.queryKey({ input }), enabled),
    input,
    select: ({ organizations }) => ({ rows: organizations, count: organizations.length }),
  });
}
