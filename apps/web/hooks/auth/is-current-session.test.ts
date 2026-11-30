import { createSession } from "@/test/factories";
import { createTestQueryClient } from "@/test/test-utils";
import { onlineManager } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";

import { authClient } from "@repo/auth/client";

import { waitForCurrentSession } from "./is-current-session";

describe("waitForCurrentSession", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.mocked(authClient.getSession).mockResolvedValue({ data: null, error: null });
    onlineManager.setOnline(true);
  });

  it("retries transient errors while online without a reconnect or query", async () => {
    vi.useFakeTimers();
    const session = createSession();
    vi.mocked(authClient.getSession)
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce({ data: session, error: null });

    const verified = waitForCurrentSession(
      createTestQueryClient(),
      session.user.id,
      session.session.id,
    );
    await vi.advanceTimersByTimeAsync(999);
    expect(authClient.getSession).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(authClient.getSession).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(2_000);

    await expect(verified).resolves.toBe(true);
    expect(authClient.getSession).toHaveBeenCalledTimes(3);
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([null, createSession({ session: { id: "another-session" } })])(
    "stops retrying when verification confirms the original session ended",
    async (data) => {
      vi.useFakeTimers();
      const session = createSession();
      vi.mocked(authClient.getSession)
        .mockRejectedValueOnce(new TypeError("Failed to fetch"))
        .mockResolvedValueOnce({ data, error: null });

      const verified = waitForCurrentSession(
        createTestQueryClient(),
        session.user.id,
        session.session.id,
      );
      await vi.advanceTimersByTimeAsync(1_000);

      await expect(verified).resolves.toBe(false);
      expect(authClient.getSession).toHaveBeenCalledTimes(2);
      expect(vi.getTimerCount()).toBe(0);
    },
  );

  it("waits for a reconnect in browsers without Promise.withResolvers", async () => {
    vi.spyOn(Promise, "withResolvers").mockImplementation(() => {
      throw new TypeError("Promise.withResolvers is not a function");
    });
    const session = createSession();
    vi.mocked(authClient.getSession)
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce({ data: session, error: null });
    onlineManager.setOnline(false);

    const verified = waitForCurrentSession(
      createTestQueryClient(),
      session.user.id,
      session.session.id,
    );
    await Promise.resolve();
    onlineManager.setOnline(true);
    await expect(verified).resolves.toBe(true);
    expect(authClient.getSession).toHaveBeenCalledTimes(2);
  });
});
