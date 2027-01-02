import { createSession } from "@/test/factories";
import { renderHook, createTestQueryClient } from "@/test/test-utils";
import { describe, expect, it, vi } from "vitest";
import { revalidateAuth } from "~/app/actions/revalidate";

import { authClient } from "@repo/auth/client";

import { useRefreshSession } from "./useRefreshSession";

describe("useRefreshSession", () => {
  it("reads past the cookie cache, then refreshes everything that shows the session", async () => {
    vi.mocked(authClient.getSession).mockResolvedValue({ data: createSession(), error: null });

    const queryClient = createTestQueryClient();
    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");

    const { result } = renderHook(() => useRefreshSession(), { queryClient });
    await result.current.mutateAsync();

    expect(authClient.getSession).toHaveBeenCalledWith({ query: { disableCookieCache: true } });
    expect(authClient.$store.notify).toHaveBeenCalledWith("$sessionSignal");
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ["auth"] });
    expect(revalidateAuth).toHaveBeenCalled();
  });

  it("refreshes nothing when the session cannot be read", async () => {
    vi.mocked(authClient.getSession).mockResolvedValue({
      data: null,
      error: { message: "Server error", status: 500, statusText: "Internal Server Error" },
    });

    const { result } = renderHook(() => useRefreshSession());
    await result.current.mutateAsync();

    expect(revalidateAuth).not.toHaveBeenCalled();
  });
});
