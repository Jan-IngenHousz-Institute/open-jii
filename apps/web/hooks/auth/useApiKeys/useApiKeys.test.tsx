import { createSession, createUseSessionResult } from "@/test/factories";
import { renderHook, waitFor } from "@/test/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { authClient, useSession } from "@repo/auth/client";

import { useApiKeys } from "./useApiKeys";

describe("useApiKeys", () => {
  beforeEach(() => {
    vi.mocked(useSession).mockReturnValue(createUseSessionResult({ data: createSession() }));
  });

  afterEach(() => {
    vi.mocked(useSession).mockReturnValue(createUseSessionResult());
    vi.mocked(authClient.apiKey.list).mockResolvedValue({
      data: { apiKeys: [], total: 0 },
      error: null,
    });
  });

  it("lists API keys sorted by createdAt descending", async () => {
    const apiKeys = [{ id: "k1", name: "CI key" }];
    vi.mocked(authClient.apiKey.list).mockResolvedValue({
      data: { apiKeys, total: 1 },
      error: null,
    });

    const { result } = renderHook(() => useApiKeys());
    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    expect(authClient.apiKey.list).toHaveBeenCalledWith({
      query: { sortBy: "createdAt", sortDirection: "desc" },
    });
    expect(result.current.data).toEqual({ apiKeys, total: 1 });
  });

  it("throws when the response contains an error", async () => {
    vi.mocked(authClient.apiKey.list).mockResolvedValue({
      data: null,
      error: { message: "Unauthorized" },
    });

    const { result } = renderHook(() => useApiKeys());
    await waitFor(() => expect(result.current.isError).toBe(true));

    expect(result.current.error).toEqual(new Error("Unauthorized"));
  });

  it("shows the next person none of the last person's keys", async () => {
    vi.mocked(authClient.apiKey.list).mockResolvedValue({
      data: { apiKeys: [{ id: "k1", name: "CI key" }], total: 1 },
      error: null,
    });
    const { result, rerender } = renderHook(() => useApiKeys());
    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    vi.mocked(authClient.apiKey.list).mockReturnValue(new Promise(() => undefined));
    vi.mocked(useSession).mockReturnValue(
      createUseSessionResult({ data: createSession({ user: { id: "user-b" } }) }),
    );
    rerender();

    expect(result.current.data).toBeUndefined();
  });

  it("asks for nothing without a session", () => {
    vi.mocked(useSession).mockReturnValue(createUseSessionResult());

    const { result } = renderHook(() => useApiKeys());

    expect(result.current.fetchStatus).toBe("idle");
    expect(authClient.apiKey.list).not.toHaveBeenCalled();
  });
});
