"use client";

import { useQuery } from "@tanstack/react-query";
import { usePrincipal } from "~/components/auth/principal-context";
import { withPrincipal } from "~/hooks/principal-query-key";
import { orpc, orpcClient } from "~/lib/orpc";

export function useAgentWrites(clientId: string, page: number) {
  const { userId, isPending: isSessionPending } = usePrincipal();
  const input = { clientId, page, pageSize: 5 };
  return useQuery({
    queryKey: withPrincipal(orpc.agentWrites.listAgentWrites.queryKey({ input }), userId),
    enabled: !isSessionPending && !!userId,
    gcTime: 0,
    queryFn: async ({ signal }) => {
      const result = await orpcClient.agentWrites.listAgentWrites(input, { signal });
      if (result.items.some((entry) => entry.userId !== userId || entry.clientId !== clientId))
        return null;
      return result;
    },
  });
}
