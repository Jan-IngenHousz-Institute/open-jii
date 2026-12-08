import { createPasskey, createSession, createUseSessionResult } from "@/test/factories";
import { renderHook, waitFor } from "@/test/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { authClient, useSession } from "@repo/auth/client";

import { usePasskeys } from "./usePasskeys";

describe("usePasskeys", () => {
  beforeEach(() => {
    vi.mocked(useSession).mockReturnValue(createUseSessionResult({ data: createSession() }));
  });

  afterEach(() => {
    vi.mocked(useSession).mockReturnValue(createUseSessionResult());
    vi.mocked(authClient.passkey.listUserPasskeys).mockResolvedValue({ data: [], error: null });
  });

  it("lists the user's passkeys", async () => {
    const passkeys = [{ id: "p1", name: "MacBook", backedUp: true }];
    vi.mocked(authClient.passkey.listUserPasskeys).mockResolvedValue({
      data: passkeys,
      error: null,
    });

    const { result } = renderHook(() => usePasskeys());
    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    expect(authClient.passkey.listUserPasskeys).toHaveBeenCalled();
    expect(result.current.data).toEqual(passkeys);
  });

  it("throws when the response contains an error", async () => {
    vi.mocked(authClient.passkey.listUserPasskeys).mockResolvedValue({
      data: null,
      error: { message: "Unauthorized" },
    });

    const { result } = renderHook(() => usePasskeys());
    await waitFor(() => expect(result.current.isError).toBe(true));

    expect(result.current.error).toEqual(new Error("Unauthorized"));
  });

  it("shows the next person none of the last person's passkeys", async () => {
    vi.mocked(authClient.passkey.listUserPasskeys).mockResolvedValue({
      data: [createPasskey()],
      error: null,
    });
    const { result, rerender } = renderHook(() => usePasskeys());
    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    vi.mocked(authClient.passkey.listUserPasskeys).mockReturnValue(new Promise(() => undefined));
    vi.mocked(useSession).mockReturnValue(
      createUseSessionResult({ data: createSession({ user: { id: "user-b" } }) }),
    );
    rerender();

    expect(result.current.data).toBeUndefined();
  });

  it("asks for nothing without a session", () => {
    vi.mocked(useSession).mockReturnValue(createUseSessionResult());

    const { result } = renderHook(() => usePasskeys());

    expect(result.current.fetchStatus).toBe("idle");
    expect(authClient.passkey.listUserPasskeys).not.toHaveBeenCalled();
  });
});
