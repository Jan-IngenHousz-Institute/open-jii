import { createLinkedAccount, createSession, createUseSessionResult } from "@/test/factories";
import { renderHook, waitFor } from "@/test/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { authClient, useSession } from "@repo/auth/client";

import { useLinkedAccounts } from "./useLinkedAccounts";

const GITHUB_ROW = createLinkedAccount({ id: "row-1", providerId: "github", accountId: "583231" });

describe("useLinkedAccounts", () => {
  beforeEach(() => {
    vi.mocked(useSession).mockReturnValue(createUseSessionResult({ data: createSession() }));
  });

  afterEach(() => {
    vi.mocked(useSession).mockReturnValue(createUseSessionResult());
  });

  it("lists the person's account rows", async () => {
    vi.mocked(authClient.listAccounts).mockResolvedValue({ data: [GITHUB_ROW], error: null });

    const { result } = renderHook(() => useLinkedAccounts());

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toEqual([GITHUB_ROW]);
  });

  it("enters the error state when the list is refused", async () => {
    vi.mocked(authClient.listAccounts).mockResolvedValue({
      data: null,
      error: { message: "Unauthorized", status: 401, statusText: "Unauthorized" },
    });

    const { result } = renderHook(() => useLinkedAccounts());

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error?.message).toBe("Unauthorized");
  });

  it("shows the next person none of the last person's account rows", async () => {
    vi.mocked(authClient.listAccounts).mockResolvedValue({ data: [GITHUB_ROW], error: null });
    const { result, rerender } = renderHook(() => useLinkedAccounts());
    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    vi.mocked(authClient.listAccounts).mockReturnValue(new Promise(() => undefined));
    vi.mocked(useSession).mockReturnValue(
      createUseSessionResult({ data: createSession({ user: { id: "user-b" } }) }),
    );
    rerender();

    expect(result.current.data).toBeUndefined();
  });

  it("asks for nothing without a session", () => {
    vi.mocked(useSession).mockReturnValue(createUseSessionResult());

    const { result } = renderHook(() => useLinkedAccounts());

    expect(result.current.fetchStatus).toBe("idle");
    expect(authClient.listAccounts).not.toHaveBeenCalled();
  });
});
