import { usePrincipal } from "@/components/auth/principal-context";
import { withPrincipal } from "@/hooks/principal-query-key";
import { orpc } from "@/lib/orpc";
import { useQuery } from "@tanstack/react-query";

/** One ROR record by its identifier. Not retried: the backend already backs off. */
export function useRorOrganization(rorId: string | null) {
  const { userId, isPending: isSessionPending } = usePrincipal();
  const input = { rorId: rorId ?? "" };

  return useQuery(
    orpc.ror.getRorOrganization.queryOptions({
      input,
      queryKey: withPrincipal(orpc.ror.getRorOrganization.queryKey({ input }), userId),
      retry: false,
      enabled: rorId !== null && !isSessionPending,
    }),
  );
}
