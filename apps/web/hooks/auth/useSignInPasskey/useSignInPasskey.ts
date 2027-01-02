"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { revalidateAuth } from "~/app/actions/revalidate";

import { authClient, didFollowAppRedirect } from "@repo/auth/client";

export class PasskeySignInError extends Error {
  name = "PasskeySignInError";
  readonly code: string | undefined;
  /** Whether the person had picked a passkey, so that the server was asked to verify it. */
  readonly hasPickedPasskey: boolean;

  constructor(
    { message, code }: { message?: string; code?: string },
    { hasPickedPasskey = false }: { hasPickedPasskey?: boolean } = {},
  ) {
    super(message);
    this.code = code;
    this.hasPickedPasskey = hasPickedPasskey;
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
 * A verified sign-in stays one when the pages cannot be refreshed after it: `isRefreshed` then says
 * that the next page has to be loaded in full, so that the server decides who is signed in.
 */
export function useSignInPasskey({ errorToast = true }: UseSignInPasskeyOptions = {}) {
  const queryClient = useQueryClient();

  return useMutation({
    meta: { errorToast },
    mutationFn: async (input?: { autoFill?: boolean }) => {
      let hasPickedPasskey = false;
      // The client passes these options only to the request that verifies a picked passkey.
      const onRequest = () => {
        hasPickedPasskey = true;
      };
      // Runtime can resolve undefined despite the client types.
      const response = (await authClient.signIn.passkey(
        input?.autoFill ? { ...input, fetchOptions: { onRequest } } : input,
      )) as Awaited<ReturnType<typeof authClient.signIn.passkey>> | undefined;
      if (!response) throw new Error("Passkey sign-in returned no response");
      if (response.error)
        throw Object.assign(
          new PasskeySignInError(response.error, { hasPickedPasskey }),
          response.error,
        );

      const { data } = response;
      if (didFollowAppRedirect(data)) return { data, isRefreshed: true };
      try {
        await queryClient.invalidateQueries({ queryKey: ["auth"] });
        await revalidateAuth();
        return { data, isRefreshed: true };
      } catch {
        return { data, isRefreshed: false };
      }
    },
  });
}
