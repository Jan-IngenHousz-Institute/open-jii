"use client";

import { NOTIFICATIONS_KEY } from "@/hooks/notifications/useNotifications/useNotifications";
import { orpc } from "@/lib/orpc";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { revalidateAuth } from "~/app/actions/revalidate";
import { useSignInAgainToast } from "~/hooks/auth/useSignInAgainToast/useSignInAgainToast";

import { authClient } from "@repo/auth/client";
import { useTranslation } from "@repo/i18n";

/**
 * Hook to prove the new address with its code. The account takes the address, verified, and
 * keeps its session and its connected accounts. A refusal comes back as `error` rather than
 * thrown; a session older than a day also gets the sign-in-again toast.
 */
export function useConfirmEmailChange() {
  const queryClient = useQueryClient();
  const { t } = useTranslation("account");
  const toastSignInAgain = useSignInAgainToast();

  return useMutation({
    mutationFn: async ({ newEmail, otp }: { newEmail: string; otp: string }) =>
      authClient.emailOtp.changeEmail({ newEmail, otp }),
    onSuccess: (response) => {
      if (response.error?.code === "SESSION_NOT_FRESH") {
        toastSignInAgain(t("signInMethods.sessionTooOld"), t("signInMethods.signInAgain"));
      }
      if (response.data) {
        // The client refreshes the session after a code sign-in, but not after this route.
        authClient.$store.notify("$sessionSignal");
        // The address has changed by now, so the change is reported without waiting on these,
        // and one that fails is let go. The organization invitations sit under `auth` too;
        // both lists are read by address.
        void Promise.allSettled([
          queryClient.invalidateQueries({ queryKey: ["auth"] }),
          queryClient.invalidateQueries({ queryKey: orpc.newsletter.getStatus.key() }),
          queryClient.invalidateQueries({ queryKey: NOTIFICATIONS_KEY }),
          revalidateAuth(),
        ]);
      }
    },
  });
}
