import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import { keepPreviousData } from "@tanstack/react-query";
import type { InfiniteData } from "@tanstack/react-query";
import { orpc } from "~/shared/api/orpc";

import type { ExperimentListResponse } from "@repo/api/domains/experiment/experiment.schema";
import { resourceLists } from "@repo/api/domains/search/resource-search";
import { DEFAULT_PAGE_SIZE, isPaginatedList, listItems } from "@repo/api/shared/listing";
import type { ResourceScope } from "@repo/api/shared/listing";

const lists = createTanstackQueryUtils(resourceLists(orpc.search.globalSearch.call));

const directoryOptions = {
  // Discover shows failures inline and Home hides its card on an unknown membership.
  meta: { suppressToast: true },
  networkMode: "offlineFirst",
  refetchOnMount: true,
  refetchOnWindowFocus: true,
  placeholderData: keepPreviousData,
} as const;

function experimentResults({ pages }: InfiniteData<ExperimentListResponse>) {
  const rows = pages.flatMap(listItems);
  const last = pages.at(-1);
  return { rows, count: last && isPaginatedList(last) ? last.totalCount : rows.length };
}

export function experimentDirectoryQuery(search?: string) {
  return lists.experiments.listExperiments.infiniteOptions({
    ...directoryOptions,
    input: (page: number) => ({ scope: "all" as const, search, page, pageSize: DEFAULT_PAGE_SIZE }),
    initialPageParam: 1,
    getNextPageParam: (last) =>
      isPaginatedList(last) && last.page < last.totalPages ? last.page + 1 : undefined,
    // These pages stay in memory only. Don't retain every term for the app's lifetime.
    gcTime: 5 * 60 * 1000,
    select: experimentResults,
  });
}

export function organizationDirectoryQuery({
  scope = "all",
  search,
  enabled = true,
}: {
  scope?: ResourceScope;
  search?: string;
  enabled?: boolean;
}) {
  return lists.organizations.listOrganizations.queryOptions({
    ...directoryOptions,
    input: { scope, search },
    enabled,
    select: ({ organizations }) => ({ rows: organizations, count: organizations.length }),
  });
}
