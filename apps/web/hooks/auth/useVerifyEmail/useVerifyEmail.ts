"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { revalidateAuth } from "~/app/actions/revalidate";

import { authClient, didFollowAppRedirect } from "@repo/auth/client";

/**
 * Hook to verify email OTP and sign in
 */
export function useVerifyEmail() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ email, code }: { email: string; code: string }) => {
      const response = await authClient.signIn.emailOtp({
        email,
        otp: code,
      });
      if (response.error || didFollowAppRedirect(response.data) || response.data?.user) {
        return response;
      }

      const session = await authClient.getSession();
      if (!session.data?.user) throw new Error("Email sign-in returned no session");
      return { data: session.data, error: null };
    },
    onSuccess: async (response) => {
      if (response.data && !didFollowAppRedirect(response.data)) {
        // Update session cache
        queryClient.setQueryData(["auth", "session"], response.data);

        // Revalidate Next.js cache
        await revalidateAuth();
      }
    },
  });
}
