"use client";

import { useQuery } from "@tanstack/react-query";
import { usePrincipal } from "~/components/auth/principal-context";
import { withPrincipal } from "~/hooks/principal-query-key";
import { orpc, orpcClient } from "~/lib/orpc";

export function disconnectedAppsKey(userId: string | undefined) {
  return withPrincipal(orpc.agentWrites.listDisconnectedApps.queryKey({ input: {} }), userId);
}

export function useDisconnectedApps() {
  const { userId, isPending: isSessionPending } = usePrincipal();
  const history = useQuery({
    queryKey: disconnectedAppsKey(userId),
    enabled: !isSessionPending && !!userId,
    gcTime: 0,
    queryFn: async ({ signal }) => {
      const clients = await orpcClient.agentWrites.listDisconnectedApps({}, { signal });
      return clients.every((client) => client.userId === userId) ? clients : null;
    },
  });
  return userId ? history : null;
}
