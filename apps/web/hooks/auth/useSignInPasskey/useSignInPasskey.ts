"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { revalidateAuth } from "~/app/actions/revalidate";

import { authClient, didFollowAppRedirect } from "@repo/auth/client";

export class PasskeySignInError extends Error {
  name = "PasskeySignInError";
  readonly code: string | undefined;

  constructor({ message, code }: { message?: string; code?: string }) {
    super(message);
    this.code = code;
  }

  // The code @simplewebauthn gives a pending ceremony that is aborted.
  get isCeremonyCancelled() {
    return this.code === "ERROR_CEREMONY_ABORTED";
  }
}

export interface UseSignInPasskeyOptions {
  errorToast?: boolean;
}

/**
 * Hook to sign in with a passkey (triggers the WebAuthn ceremony).
 * The sign-in response always resolves with { data, error }, so errors
 * (including user cancellation) are rethrown as PasskeySignInError for onError handling.
 */
export function useSignInPasskey({ errorToast = true }: UseSignInPasskeyOptions = {}) {
  const queryClient = useQueryClient();

  return useMutation({
    meta: { errorToast },
    mutationFn: async (input?: { autoFill?: boolean }) => {
      // Runtime can resolve undefined despite the client types.
      const response = (await authClient.signIn.passkey(input)) as
        | Awaited<ReturnType<typeof authClient.signIn.passkey>>
        | undefined;
      if (!response) throw new Error("Passkey sign-in returned no response");
      if (response.error)
        throw Object.assign(new PasskeySignInError(response.error), response.error);
      return response.data;
    },
    onSuccess: async (data) => {
      if (didFollowAppRedirect(data)) return;
      await queryClient.invalidateQueries({ queryKey: ["auth"] });
      await revalidateAuth();
    },
  });
}
