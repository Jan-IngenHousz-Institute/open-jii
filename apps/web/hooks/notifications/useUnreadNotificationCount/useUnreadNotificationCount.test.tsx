import { createSession, createUseSessionResult } from "@/test/factories";
import { server } from "@/test/msw/server";
import { createTestQueryClient, renderHook, waitFor } from "@/test/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";

import { contract } from "@repo/api/contract";
import { useSession } from "@repo/auth/client";

import { useUnreadNotificationCount } from "./useUnreadNotificationCount";

describe("useUnreadNotificationCount", () => {
  afterEach(() => {
    vi.mocked(useSession).mockReturnValue(createUseSessionResult());
  });

  it("stops asking for the count once the session has ended", async () => {
    const countRequest = server.mount(contract.notifications.getUnreadNotificationCount, {
      body: { count: 1 },
    });
    vi.mocked(useSession).mockReturnValue(createUseSessionResult({ data: createSession() }));
    const queryClient = createTestQueryClient();
    const { result, rerender } = renderHook(() => useUnreadNotificationCount(), { queryClient });
    await waitFor(() => expect(result.current.data).toEqual({ count: 1 }));

    vi.mocked(useSession).mockReturnValue(createUseSessionResult());
    rerender();

    expect(queryClient.isFetching()).toBe(0);
    expect(countRequest.callCount).toBe(1);
  });
});
