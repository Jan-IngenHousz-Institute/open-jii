import { usePrincipal } from "@/components/auth/principal-context";
import { withPrincipal } from "@/hooks/principal-query-key";
import { orpc } from "@/lib/orpc";
import { useQuery } from "@tanstack/react-query";

/**
 * One ROR record by its identifier. Not retried: the backend already backs off.
 *
 * `reloadInBackground: false` reads the record afresh each time the caller mounts, whatever
 * copy the web holds, and never again unless the caller refetches: for a reader whose record
 * must not change under the person looking at it.
 */
export function useRorOrganization(
  rorId: string | null,
  { reloadInBackground = true }: { reloadInBackground?: boolean } = {},
) {
  const { userId, isPending: isSessionPending } = usePrincipal();
  const input = { rorId: rorId ?? "" };

  return useQuery(
    orpc.organizations.getRorOrganization.queryOptions({
      input,
      queryKey: withPrincipal(orpc.organizations.getRorOrganization.queryKey({ input }), userId),
      retry: false,
      enabled: rorId !== null && !isSessionPending,
      ...(reloadInBackground
        ? {}
        : {
            staleTime: Infinity,
            refetchOnMount: "always",
            refetchOnWindowFocus: false,
            refetchOnReconnect: false,
          }),
    }),
  );
}
