import { usePrincipal } from "@/components/auth/principal-context";
import { ANONYMOUS_PRINCIPAL, withPrincipal } from "@/hooks/principal-query-key";
import { orpc } from "@/lib/orpc";
import { hashKey, useQuery } from "@tanstack/react-query";

import type { GlobalSearchQuery } from "@repo/api/domains/search/search.schema";

import { useDebounce } from "./useDebounce";

const MIN_QUERY_LENGTH = 2;
// Short enough that results follow a pause in typing at once, long enough to skip keystrokes.
const SEARCH_DEBOUNCE_MS = 150;
const DEFAULT_LIMIT = 20;

type SearchFilters = Pick<GlobalSearchQuery, "types" | "excludeTypes" | "sort">;

export function useGlobalSearch(query: string, limit = DEFAULT_LIMIT, filters: SearchFilters = {}) {
  const { userId, isPending: isSessionPending } = usePrincipal();
  const principal = userId ?? ANONYMOUS_PRINCIPAL;
  const trimmed = query.trim();
  const [debouncedQuery, isDebounced] = useDebounce(trimmed, SEARCH_DEBOUNCE_MS);
  const enabled = debouncedQuery.length >= MIN_QUERY_LENGTH;
  const queryEnabled = enabled && !isSessionPending && !!userId;
  const input = {
    query: debouncedQuery,
    limit,
    sort: filters.sort?.length ? filters.sort : undefined,
    types: filters.types?.length ? filters.types : undefined,
    excludeTypes: filters.excludeTypes?.length ? filters.excludeTypes : undefined,
  };

  const scope =
    input.types || input.excludeTypes || input.sort
      ? hashKey([input.types, input.excludeTypes, input.sort])
      : undefined;
  const result = useQuery(
    orpc.search.globalSearch.queryOptions({
      input,
      queryKey: withPrincipal(orpc.search.globalSearch.queryKey({ input }), userId),
      enabled: queryEnabled,
      meta: scope ? { principal, scope } : { principal },
      // Retain results during typing only within the same account, filters and order.
      placeholderData: (previous, previousQuery) =>
        previousQuery?.meta?.principal === principal && previousQuery.meta.scope === scope
          ? previous
          : undefined,
    }),
  );

  const isSearching =
    trimmed.length >= MIN_QUERY_LENGTH &&
    (isSessionPending || !isDebounced || (queryEnabled && result.isFetching));

  return {
    ...result,
    results: result.data && "results" in result.data ? result.data.results : [],
    isSearching,
    enabled,
    minQueryLength: MIN_QUERY_LENGTH,
  };
}
