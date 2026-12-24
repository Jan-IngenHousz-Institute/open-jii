import { createTestQueryClient, renderHook } from "@/test/test-utils";
import { renderHook as renderHookWithoutProviders } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { revalidateAuth } from "~/app/actions/revalidate";
import { QueryProvider } from "~/providers/QueryProvider";

import { authClient } from "@repo/auth/client";
import { toast } from "@repo/ui/hooks/use-toast";

import { PasskeySignInError, useSignInPasskey } from "./useSignInPasskey";

describe("useSignInPasskey", () => {
  it("signs in with a passkey and invalidates auth queries", async () => {
    vi.mocked(authClient.signIn.passkey).mockResolvedValue({ data: null, error: null } as never);

    const queryClient = createTestQueryClient();
    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");

    const { result } = renderHook(() => useSignInPasskey(), { queryClient });
    const data = await result.current.mutateAsync(undefined);

    expect(authClient.signIn.passkey).toHaveBeenCalledWith(undefined);
    expect(data).toEqual({ data: null, isRefreshed: true });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ["auth"] });
    expect(revalidateAuth).toHaveBeenCalled();
  });

  it("stands by a verified sign-in when the pages cannot be refreshed", async () => {
    vi.mocked(authClient.signIn.passkey).mockResolvedValue({ data: null, error: null } as never);
    vi.mocked(revalidateAuth).mockRejectedValueOnce(new TypeError("Failed to fetch"));

    const { result } = renderHook(() => useSignInPasskey());

    await expect(result.current.mutateAsync({ autoFill: true })).resolves.toEqual({
      data: null,
      isRefreshed: false,
    });
  });

  it("passes autoFill through for conditional UI", async () => {
    vi.mocked(authClient.signIn.passkey).mockResolvedValue({ data: null, error: null } as never);

    const { result } = renderHook(() => useSignInPasskey());
    await result.current.mutateAsync({ autoFill: true });

    expect(authClient.signIn.passkey).toHaveBeenCalledWith(
      expect.objectContaining({ autoFill: true }),
    );
  });

  it("throws when the response contains an error", async () => {
    vi.mocked(authClient.signIn.passkey).mockResolvedValue({
      data: null,
      error: { message: "Ceremony cancelled" },
    } as never);

    const { result } = renderHook(() => useSignInPasskey());

    await expect(result.current.mutateAsync(undefined)).rejects.toThrow("Ceremony cancelled");
  });

  it.each([
    {
      code: "ERROR_CEREMONY_ABORTED",
      message: "Auth cancelled",
      status: 400,
      statusText: "BAD_REQUEST",
      isCeremonyCancelled: true,
    },
    {
      code: "ERROR_PASSTHROUGH_SEE_CAUSE_PROPERTY",
      message: "Auth cancelled",
      status: 400,
      statusText: "BAD_REQUEST",
      isCeremonyCancelled: false,
    },
    {
      code: "PASSKEY_NOT_FOUND",
      message: "Passkey not found",
      status: 401,
      statusText: "Unauthorized",
      isCeremonyCancelled: false,
    },
  ])(
    "rejects with the client's $code code and tells a cancelled ceremony apart",
    async ({ isCeremonyCancelled, ...error }) => {
      vi.mocked(authClient.signIn.passkey).mockResolvedValue({ data: null, error });

      const { result } = renderHook(() => useSignInPasskey());
      const rejection = await result.current
        .mutateAsync(undefined)
        .catch((caught: unknown) => caught);

      expect(rejection).toBeInstanceOf(PasskeySignInError);
      expect(rejection).toMatchObject({
        code: error.code,
        message: error.message,
        isCeremonyCancelled,
      });
    },
  );

  it.each([true, false])(
    "tells whether a passkey was picked before a failure: %s",
    async (picked) => {
      vi.mocked(authClient.signIn.passkey).mockImplementation(async (options) => {
        if (picked) await options?.fetchOptions?.onRequest?.({} as never);
        return {
          data: null,
          error: { message: "Server error", status: 500, statusText: "Internal Server Error" },
        };
      });

      const { result } = renderHook(() => useSignInPasskey());

      await expect(result.current.mutateAsync({ autoFill: true })).rejects.toMatchObject({
        hasPickedPasskey: picked,
      });
    },
  );

  it("keeps a failure out of the app-wide error toast when asked to", async () => {
    vi.mocked(authClient.signIn.passkey).mockResolvedValue({
      data: null,
      error: {
        code: "ERROR_CEREMONY_ABORTED",
        message: "Auth cancelled",
        status: 400,
        statusText: "BAD_REQUEST",
      },
    });

    const { result } = renderHookWithoutProviders(() => useSignInPasskey({ errorToast: false }), {
      wrapper: QueryProvider,
    });

    await expect(result.current.mutateAsync({ autoFill: true })).rejects.toThrow("Auth cancelled");
    expect(toast).not.toHaveBeenCalled();
  });

  it("throws when the response is undefined", async () => {
    vi.mocked(authClient.signIn.passkey).mockResolvedValue(undefined as never);

    const { result } = renderHook(() => useSignInPasskey());

    await expect(result.current.mutateAsync(undefined)).rejects.toThrow(
      "Passkey sign-in returned no response",
    );
  });
});
