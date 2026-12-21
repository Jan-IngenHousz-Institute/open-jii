import { useQuery } from "@tanstack/react-query";
import { useSession } from "~/features/auth/hooks/use-session";
import { orpc } from "~/shared/api/orpc";

/**
 * The caller's own memberships, personal workspace included. Keyed by the signed-in user, so
 * another account never reads the previous one's list from the cache.
 */
export function useMyOrganizations() {
  const { user } = useSession();
  const principal = user?.id;

  return useQuery(
    orpc.organizations.listMyOrganizations.queryOptions({
      queryKey: [...orpc.organizations.listMyOrganizations.queryKey({}), { principal }],
      enabled: principal !== undefined,
      meta: { suppressToast: true },
      refetchOnMount: true,
    }),
  );
}
