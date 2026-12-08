import { renderHook } from "@/test/test-utils";
import { describe, expect, it, vi } from "vitest";

import { authClient } from "@repo/auth/client";
import { toast } from "@repo/ui/hooks/use-toast";

import { useRequestEmailChange } from "./useRequestEmailChange";

describe("useRequestEmailChange", () => {
  it("asks for a code for the new address", async () => {
    const { result } = renderHook(() => useRequestEmailChange());

    const response = await result.current.mutateAsync("carol@uni.edu");

    expect(authClient.emailOtp.requestEmailChange).toHaveBeenCalledWith({
      newEmail: "carol@uni.edu",
    });
    expect(response.data).toEqual({ success: true });
  });

  it("hands back a refusal for the form to show", async () => {
    vi.mocked(authClient.emailOtp.requestEmailChange).mockResolvedValue({
      data: null,
      error: {
        message: "This email is already associated with another account",
        status: 400,
        statusText: "Bad Request",
      },
    });

    const { result } = renderHook(() => useRequestEmailChange());
    const response = await result.current.mutateAsync("taken@uni.edu");

    expect(response.error?.message).toBe("This email is already associated with another account");
    expect(toast).not.toHaveBeenCalled();
  });

  it("offers a fresh sign-in, and hands the refusal back, when the session is too old", async () => {
    vi.mocked(authClient.emailOtp.requestEmailChange).mockResolvedValue({
      data: null,
      error: { code: "SESSION_NOT_FRESH", message: "", status: 403, statusText: "Forbidden" },
    });

    const { result } = renderHook(() => useRequestEmailChange());
    const response = await result.current.mutateAsync("carol@uni.edu");

    expect(response.error?.code).toBe("SESSION_NOT_FRESH");
    expect(toast).toHaveBeenCalledWith(
      expect.objectContaining({
        description: "signInMethods.sessionTooOld",
        variant: "destructive",
      }),
    );
    expect(vi.mocked(toast).mock.calls[0]?.[0].action).toBeDefined();
  });
});
