import { usePrincipal } from "@/components/auth/principal-context";
import { withPrincipal } from "@/hooks/principal-query-key";
import { isOrcidUnavailable } from "@/hooks/profile/orcid-import-error";
import { orpc } from "@/lib/orpc";
import { useQuery } from "@tanstack/react-query";

import type { OrcidImportPreview } from "@repo/api/domains/user/orcid-import.schema";

export type OrcidImportRead =
  | { status: "reading" }
  | { status: "ready"; preview: OrcidImportPreview }
  | { status: "unreachable" }
  | { status: "failed" };

/**
 * What the signed-in person's ORCID record offers their profile. Read afresh each time the
 * caller mounts and never again unless it asks, so the rows cannot change under the person
 * looking at them; not retried, because the backend already backs off.
 */
export function useOrcidImport() {
  const { userId, isPending: isSessionPending } = usePrincipal();
  const query = useQuery(
    orpc.users.getOrcidImport.queryOptions({
      queryKey: withPrincipal(orpc.users.getOrcidImport.queryKey(), userId),
      retry: false,
      enabled: !isSessionPending,
      staleTime: Infinity,
      refetchOnMount: "always",
      refetchOnWindowFocus: false,
      refetchOnReconnect: false,
    }),
  );

  // A copy kept from an earlier opening is never shown, and a failed read is never empty rows.
  // A read waiting for the network to come back is shown as failed, with the copy it would
  // otherwise leave in place hidden.
  const read: OrcidImportRead = query.isPaused
    ? { status: "failed" }
    : !query.isFetchedAfterMount || query.isFetching
      ? { status: "reading" }
      : query.isError
        ? isOrcidUnavailable(query.error)
          ? { status: "unreachable" }
          : { status: "failed" }
        : query.data
          ? { status: "ready", preview: query.data }
          : { status: "reading" };

  return { read, refetch: query.refetch };
}
