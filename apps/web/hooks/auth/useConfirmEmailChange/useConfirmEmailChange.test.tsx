import { NOTIFICATIONS_KEY } from "@/hooks/notifications/useNotifications/useNotifications";
import { myOrganizationInvitationsQueryKey } from "@/hooks/organization/organization-cache";
import { withPrincipal } from "@/hooks/principal-query-key";
import { orpc } from "@/lib/orpc";
import { createTestQueryClient, renderHook, waitFor } from "@/test/test-utils";
import { describe, expect, it, vi } from "vitest";
import { revalidateAuth } from "~/app/actions/revalidate";

import { authClient } from "@repo/auth/client";
import { toast } from "@repo/ui/hooks/use-toast";

import { useConfirmEmailChange } from "./useConfirmEmailChange";

describe("useConfirmEmailChange", () => {
  it("proves the address with its code and refreshes the session everywhere", async () => {
    const queryClient = createTestQueryClient();
    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");

    const { result } = renderHook(() => useConfirmEmailChange(), { queryClient });
    await result.current.mutateAsync({ newEmail: "carol@uni.edu", otp: "123456" });

    expect(authClient.emailOtp.changeEmail).toHaveBeenCalledWith({
      newEmail: "carol@uni.edu",
      otp: "123456",
    });
    expect(authClient.$store.notify).toHaveBeenCalledWith("$sessionSignal");
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ["auth"] });
    expect(revalidateAuth).toHaveBeenCalled();
  });

  it("reports a confirmed change without waiting on the refreshes, which it still starts", async () => {
    const queryClient = createTestQueryClient();
    const invalidateSpy = vi
      .spyOn(queryClient, "invalidateQueries")
      .mockReturnValue(new Promise<void>(() => undefined));
    vi.mocked(revalidateAuth).mockReturnValueOnce(new Promise<void>(() => undefined));

    const { result } = renderHook(() => useConfirmEmailChange(), { queryClient });
    const answer = await result.current.mutateAsync({ newEmail: "carol@uni.edu", otp: "123456" });

    expect(answer).toEqual({ data: { success: true }, error: null });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(authClient.$store.notify).toHaveBeenCalledWith("$sessionSignal");
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ["auth"] });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: orpc.newsletter.getStatus.key() });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: NOTIFICATIONS_KEY });
    expect(revalidateAuth).toHaveBeenCalled();
  });

  it("lets a refresh that fails go without an unhandled rejection", async () => {
    vi.mocked(revalidateAuth).mockRejectedValueOnce(new TypeError("Failed to fetch"));
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);

    try {
      const { result } = renderHook(() => useConfirmEmailChange());
      await result.current.mutateAsync({ newEmail: "carol@uni.edu", otp: "123456" });
      await waitFor(() => expect(result.current.isSuccess).toBe(true));
      await new Promise((resolve) => setImmediate(resolve));

      expect(revalidateAuth).toHaveBeenCalled();
      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      process.off("unhandledRejection", unhandled);
    }
  });

  it.each([
    ["refetches", { data: { status: true }, error: null }, true],
    [
      "leaves alone",
      {
        data: null,
        error: {
          code: "INVALID_OTP",
          message: "Invalid OTP",
          status: 400,
          statusText: "Bad Request",
        },
      },
      false,
    ],
  ] as const)("%s the bell, where the change writes a notice", async (_case, answer, refetched) => {
    vi.mocked(authClient.emailOtp.changeEmail).mockResolvedValue(answer);
    const queryClient = createTestQueryClient();
    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");
    const unreadKey = withPrincipal(
      orpc.notifications.getUnreadNotificationCount.queryKey(),
      "user-1",
    );
    queryClient.setQueryData(unreadKey, { count: 0 });

    const { result } = renderHook(() => useConfirmEmailChange(), { queryClient });
    await result.current.mutateAsync({ newEmail: "carol@uni.edu", otp: "123456" });

    expect(
      invalidateSpy.mock.calls.some(([filters]) => filters?.queryKey === NOTIFICATIONS_KEY),
    ).toBe(refetched);
    expect(queryClient.getQueryState(unreadKey)?.isInvalidated).toBe(refetched);
  });

  it("refetches the newsletter status and the invitations, both read by address", async () => {
    const queryClient = createTestQueryClient();
    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");
    const invitationsKey = myOrganizationInvitationsQueryKey("user-1");
    const newsletterKey = orpc.newsletter.getStatus.key();
    queryClient.setQueryData(invitationsKey, []);
    queryClient.setQueryData(newsletterKey, { status: "subscribed" });

    const { result } = renderHook(() => useConfirmEmailChange(), { queryClient });
    await result.current.mutateAsync({ newEmail: "carol@uni.edu", otp: "123456" });

    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: newsletterKey });
    expect(queryClient.getQueryState(newsletterKey)?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(invitationsKey)?.isInvalidated).toBe(true);
  });

  it("offers a fresh sign-in, and hands the refusal back, when the session is too old", async () => {
    vi.mocked(authClient.emailOtp.changeEmail).mockResolvedValue({
      data: null,
      error: { code: "SESSION_NOT_FRESH", message: "", status: 403, statusText: "Forbidden" },
    });

    const { result } = renderHook(() => useConfirmEmailChange());
    const response = await result.current.mutateAsync({ newEmail: "carol@uni.edu", otp: "1" });

    expect(response.error?.code).toBe("SESSION_NOT_FRESH");
    await waitFor(() =>
      expect(toast).toHaveBeenCalledWith(
        expect.objectContaining({
          description: "signInMethods.sessionTooOld",
          variant: "destructive",
        }),
      ),
    );
    expect(authClient.$store.notify).not.toHaveBeenCalled();
  });

  it("changes nothing on a wrong code and hands the refusal back", async () => {
    vi.mocked(authClient.emailOtp.changeEmail).mockResolvedValue({
      data: null,
      error: {
        code: "INVALID_OTP",
        message: "Invalid OTP",
        status: 400,
        statusText: "Bad Request",
      },
    });

    const { result } = renderHook(() => useConfirmEmailChange());
    const response = await result.current.mutateAsync({ newEmail: "carol@uni.edu", otp: "000000" });

    expect(response.error?.message).toBe("Invalid OTP");
    expect(authClient.$store.notify).not.toHaveBeenCalled();
    expect(toast).not.toHaveBeenCalled();
    expect(revalidateAuth).not.toHaveBeenCalled();
  });
});
