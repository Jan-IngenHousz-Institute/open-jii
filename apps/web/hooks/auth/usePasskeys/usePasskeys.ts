"use client";

import { usePrincipal } from "@/components/auth/principal-context";
import { withPrincipal } from "@/hooks/principal-query-key";
import { useQuery } from "@tanstack/react-query";

import { authClient } from "@repo/auth/client";

export const PASSKEYS_KEY = ["auth", "passkeys"] as const;

/**
 * Hook to list the current user's passkeys
 */
export function usePasskeys() {
  const { userId, isPending: isSessionPending } = usePrincipal();

  return useQuery({
    queryKey: withPrincipal(PASSKEYS_KEY, userId),
    queryFn: async () => {
      const response = await authClient.passkey.listUserPasskeys();
      if (response.error) throw new Error(response.error.message);
      return response.data;
    },
    enabled: !isSessionPending && !!userId,
  });
}
