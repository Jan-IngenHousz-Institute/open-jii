import { usePrincipal } from "@/components/auth/principal-context";
import { isRorUnavailable } from "@/hooks/organization/ror-error";
import { withPrincipal } from "@/hooks/principal-query-key";
import { useDebounce } from "@/hooks/useDebounce";
import { orpc } from "@/lib/orpc";
import { useQuery, useQueryClient } from "@tanstack/react-query";

import type { RorSearchItem } from "@repo/api/domains/organization/organization.schema";

const MIN_QUERY_LENGTH = 2;

export type RorSearchState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "results"; organizations: RorSearchItem[] }
  | { status: "empty" }
  | { status: "unreachable" }
  | { status: "error" };

type RorSearch = RorSearchState & {
  retry: () => void;
  /** Asks ROR once more for the same text, past any answer the backend has cached. */
  askAfresh: () => void;
};

/**
 * ROR search for what is typed, asked once the text has two characters and typing has
 * paused for `pauseMs`. Not retried: the backend already backs off a failed query.
 */
export function useRorSearch(term: string, pauseMs = 300): RorSearch {
  const queryClient = useQueryClient();
  const { userId, isPending: isSessionPending } = usePrincipal();
  const [debouncedTerm, isDebounced] = useDebounce(term.trim(), pauseMs);
  const input = { query: debouncedTerm };
  const isAsked = debouncedTerm.length >= MIN_QUERY_LENGTH;
  const queryKey = withPrincipal(
    orpc.organizations.searchRorOrganizations.queryKey({ input }),
    userId,
  );

  const query = useQuery(
    orpc.organizations.searchRorOrganizations.queryOptions({
      input,
      queryKey,
      retry: false,
      enabled: isAsked && !isSessionPending,
    }),
  );
  const retry = () => void query.refetch();
  // Under the same key, so the open list shows the answer and later reads find it.
  const askAfresh = () => {
    if (!isAsked) return;
    // A search still in flight for this text would be joined, and the flag never sent.
    queryClient
      .cancelQueries({ queryKey })
      .then(() =>
        queryClient.fetchQuery({
          queryKey,
          queryFn: ({ signal }) =>
            orpc.organizations.searchRorOrganizations.call({ ...input, fresh: "true" }, { signal }),
          staleTime: 0,
        }),
      )
      // A failure is the query's own state, which the list shows.
      .catch(() => undefined);
  };

  const actions = { retry, askAfresh };
  if (term.trim().length < MIN_QUERY_LENGTH) return { status: "idle", ...actions };
  if (!isDebounced || query.isFetching || query.isPending) return { status: "loading", ...actions };
  if (query.isError) {
    return { status: isRorUnavailable(query.error) ? "unreachable" : "error", ...actions };
  }
  const { organizations } = query.data;
  return organizations.length > 0
    ? { status: "results", organizations, ...actions }
    : { status: "empty", ...actions };
}
