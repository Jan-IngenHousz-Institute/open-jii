import { usePrincipal } from "@/components/auth/principal-context";
import { withPrincipal } from "@/hooks/principal-query-key";
import { isRorUnavailable } from "@/hooks/ror/ror-error";
import { useDebounce } from "@/hooks/useDebounce";
import { orpc } from "@/lib/orpc";
import { useQuery } from "@tanstack/react-query";

import type { RorOrganization } from "@repo/api/domains/ror/ror.schema";

const MIN_QUERY_LENGTH = 2;

export type RorSearchState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "results"; organizations: RorOrganization[] }
  | { status: "empty" }
  | { status: "unreachable" }
  | { status: "error" };

/**
 * ROR search for what is typed, asked once the text has two characters and typing has
 * paused. Not retried: the backend already backs off a failed query.
 */
export function useRorSearch(term: string): RorSearchState & { retry: () => void } {
  const { userId, isPending: isSessionPending } = usePrincipal();
  const [debouncedTerm, isDebounced] = useDebounce(term.trim());
  const input = { query: debouncedTerm };
  const isAsked = debouncedTerm.length >= MIN_QUERY_LENGTH;

  const query = useQuery(
    orpc.ror.searchRorOrganizations.queryOptions({
      input,
      queryKey: withPrincipal(orpc.ror.searchRorOrganizations.queryKey({ input }), userId),
      retry: false,
      enabled: isAsked && !isSessionPending,
    }),
  );
  const retry = () => void query.refetch();

  if (term.trim().length < MIN_QUERY_LENGTH) return { status: "idle", retry };
  if (!isDebounced || query.isFetching || query.isPending) return { status: "loading", retry };
  if (query.isError) {
    return { status: isRorUnavailable(query.error) ? "unreachable" : "error", retry };
  }
  const { organizations } = query.data;
  return organizations.length > 0
    ? { status: "results", organizations, retry }
    : { status: "empty", retry };
}
