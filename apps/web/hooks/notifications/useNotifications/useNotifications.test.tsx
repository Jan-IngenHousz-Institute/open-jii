import { createSession, createUseSessionResult } from "@/test/factories";
import { server } from "@/test/msw/server";
import { createTestQueryClient, renderHook, waitFor } from "@/test/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";

import { contract } from "@repo/api/contract";
import { useSession } from "@repo/auth/client";

import { useNotifications } from "./useNotifications";

describe("useNotifications", () => {
  afterEach(() => {
    vi.mocked(useSession).mockReturnValue(createUseSessionResult());
  });

  it("stops asking for the list once the session has ended", async () => {
    const listRequest = server.mount(contract.notifications.listNotifications, {
      body: { items: [], page: 1, pageSize: 10, totalPages: 0, totalCount: 0 },
    });
    vi.mocked(useSession).mockReturnValue(createUseSessionResult({ data: createSession() }));
    const queryClient = createTestQueryClient();
    const { result, rerender } = renderHook(() => useNotifications({ page: 1 }), {
      queryClient,
    });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    vi.mocked(useSession).mockReturnValue(createUseSessionResult());
    rerender();

    expect(queryClient.isFetching()).toBe(0);
    expect(listRequest.callCount).toBe(1);
  });
});
