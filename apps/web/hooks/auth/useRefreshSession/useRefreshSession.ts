"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { revalidateAuth } from "~/app/actions/revalidate";

import { authClient } from "@repo/auth/client";

/**
 * Hook to load the session from the server after the account changed outside the auth routes.
 * The session cookie keeps a copy of the account for up to a day; this replaces that copy.
 */
export function useRefreshSession() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: () => authClient.getSession({ query: { disableCookieCache: true } }),
    onSuccess: async (response) => {
      if (response.data) {
        authClient.$store.notify("$sessionSignal");
        await queryClient.invalidateQueries({ queryKey: ["auth"] });

        // `registered` decides whether the platform layout redirects to registration, and a
        // prefetch made before the change would keep replaying that redirect.
        await revalidateAuth();
      }
    },
  });
}
