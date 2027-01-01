"use client";

import { usePrincipal } from "@/components/auth/principal-context";
import { withPrincipal } from "@/hooks/principal-query-key";
import { useQuery } from "@tanstack/react-query";

import { authClient } from "@repo/auth/client";

export const API_KEYS_KEY = ["auth", "api-keys"] as const;

/**
 * Hook to list the current user's API keys (newest first)
 */
export function useApiKeys() {
  const { userId, isPending: isSessionPending } = usePrincipal();

  return useQuery({
    queryKey: withPrincipal(API_KEYS_KEY, userId),
    queryFn: async () => {
      const response = await authClient.apiKey.list({
        query: { sortBy: "createdAt", sortDirection: "desc" },
      });
      if (response.error) throw new Error(response.error.message);
      return response.data;
    },
    enabled: !isSessionPending && !!userId,
  });
}
