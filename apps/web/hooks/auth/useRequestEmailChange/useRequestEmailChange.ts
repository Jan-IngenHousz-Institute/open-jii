"use client";

import { useMutation } from "@tanstack/react-query";
import { useSignInAgainToast } from "~/hooks/auth/useSignInAgainToast/useSignInAgainToast";

import { authClient } from "@repo/auth/client";
import { useTranslation } from "@repo/i18n";

/**
 * Hook to send a code to the address an account is changing to. A refusal comes back as
 * `error` rather than thrown, for the form to show; a session older than a day also gets
 * the sign-in-again toast.
 */
export function useRequestEmailChange() {
  const { t } = useTranslation("account");
  const toastSignInAgain = useSignInAgainToast();

  return useMutation({
    mutationFn: async (newEmail: string) => authClient.emailOtp.requestEmailChange({ newEmail }),
    onSuccess: (response) => {
      if (response.error?.code === "SESSION_NOT_FRESH") {
        toastSignInAgain(t("signInMethods.sessionTooOld"), t("signInMethods.signInAgain"));
      }
    },
  });
}
