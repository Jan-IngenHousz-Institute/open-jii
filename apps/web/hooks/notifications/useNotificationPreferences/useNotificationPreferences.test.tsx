import { createSession, createUseSessionResult } from "@/test/factories";
import { server } from "@/test/msw/server";
import { createTestQueryClient, renderHook, waitFor } from "@/test/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";

import { contract } from "@repo/api/contract";
import { useSession } from "@repo/auth/client";

import { useNotificationPreferences } from "./useNotificationPreferences";

describe("useNotificationPreferences", () => {
  afterEach(() => {
    vi.mocked(useSession).mockReturnValue(createUseSessionResult());
  });

  it("stops asking for the preferences once the session has ended", async () => {
    const preferencesRequest = server.mount(contract.notifications.getNotificationPreferences, {
      body: { preferences: [] },
    });
    vi.mocked(useSession).mockReturnValue(createUseSessionResult({ data: createSession() }));
    const queryClient = createTestQueryClient();
    const { result, rerender } = renderHook(() => useNotificationPreferences(), { queryClient });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    vi.mocked(useSession).mockReturnValue(createUseSessionResult());
    rerender();

    expect(queryClient.isFetching()).toBe(0);
    expect(preferencesRequest.callCount).toBe(1);
  });
});
