import { PrincipalProvider } from "@/components/auth/principal-context";
import { createSession, createUseSessionResult } from "@/test/factories";
import { server } from "@/test/msw/server";
import { act, AllProviders, createTestQueryClient, renderHook, waitFor } from "@/test/test-utils";
import { renderHook as renderHookIn } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { contract } from "@repo/api/contract";
import { useSession } from "@repo/auth/client";

import { useUpdateNotificationPreference } from "../useUpdateNotificationPreference/useUpdateNotificationPreference";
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

  it("loads and saves for the server's user while the browser's session loads", async () => {
    const requests = { category: "requests_and_invitations", channel: "email" } as const;
    const row = { ...requests, locked: false, available: true };
    server.mount(contract.notifications.getNotificationPreferences, {
      body: { preferences: [{ ...row, enabled: true }] },
    });
    server.mount(contract.notifications.updateNotificationPreference, {
      body: { preferences: [{ ...row, enabled: false }] },
    });
    vi.mocked(useSession).mockReturnValue(createUseSessionResult({ isPending: true }));
    const { result } = renderHookIn(
      () => ({
        preferences: useNotificationPreferences(),
        update: useUpdateNotificationPreference(),
      }),
      {
        wrapper: ({ children }) => (
          <AllProviders>
            <PrincipalProvider userId="user-1" sessionId="session-1">
              {children}
            </PrincipalProvider>
          </AllProviders>
        ),
      },
    );
    await waitFor(() => expect(result.current.preferences.data?.preferences[0].enabled).toBe(true));

    await act(() => result.current.update.mutateAsync({ ...requests, enabled: false }));

    await waitFor(() =>
      expect(result.current.preferences.data?.preferences[0].enabled).toBe(false),
    );
  });
});
