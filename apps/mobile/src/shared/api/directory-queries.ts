import { ORPCError } from "@orpc/client";
import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import type { InfiniteData, QueryKey } from "@tanstack/react-query";
import { orpc } from "~/shared/api/orpc";

import type { ExperimentListResponse } from "@repo/api/domains/experiment/experiment.schema";
import { resourceLists } from "@repo/api/domains/search/resource-search";
import { DEFAULT_PAGE_SIZE, isPaginatedList, listItems } from "@repo/api/shared/listing";
import type { ResourceScope } from "@repo/api/shared/listing";

// A preview update may arrive before the API. Earlier servers either require a
// keyword or ignore the view and return global matches. Only those need a retry.
const lists = createTanstackQueryUtils(
  resourceLists(async (input, options) => {
    const result = await orpc.search.globalSearch.call(input, options).catch((error: unknown) => {
      // Before list views, global search rejected experiment keywords over 200 characters.
      const legacyLength = input.view === "experiment" && input.query && input.query.length > 200;
      if (!(error instanceof ORPCError) || error.status !== 400 || (input.query && !legacyLength)) {
        throw error;
      }
    });
    if (result !== undefined && !("results" in result)) return result;
    if (options?.signal?.aborted)
      throw options.signal.reason ?? new Error("Directory request cancelled");
    if (input.view === "experiment") {
      const { view, query: search, ...filters } = input;
      return {
        view,
        data: await orpc.experiments.listExperiments.call({ ...filters, search }, options),
      };
    }
    if (input.view === "organization") {
      const { view, query: search, ...filters } = input;
      return {
        view,
        data: await orpc.organizations.listOrganizations.call({ ...filters, search }, options),
      };
    }
    throw new Error("Unsupported directory");
  }),
);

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
