import { createSession, createUseSessionResult } from "@/test/factories";
import { render, screen, userEvent, waitFor } from "@/test/test-utils";
import { afterEach, describe, expect, it, vi, beforeEach } from "vitest";

import { authClient, useSession } from "@repo/auth/client";

import { ApiKeysCard } from "./api-keys-card";

const DAY = 86_400_000;

describe("ApiKeysCard", () => {
  beforeEach(() => {
    vi.mocked(useSession).mockReturnValue(createUseSessionResult({ data: createSession() }));
    vi.mocked(authClient.apiKey.list).mockResolvedValue({
      data: { apiKeys: [], total: 0 },
      error: null,
    });
  });

  afterEach(() => {
    vi.mocked(useSession).mockReturnValue(createUseSessionResult());
  });

  it("drops the key rows once the session has ended", async () => {
    vi.mocked(authClient.apiKey.list).mockResolvedValue({
      data: {
        apiKeys: [
          {
            id: "k1",
            name: "CI key",
            start: "jii_abc",
            createdAt: "2026-07-01T00:00:00.000Z",
            expiresAt: null,
            lastRequest: null,
          },
        ],
        total: 1,
      },
      error: null,
    });
    const { rerender } = render(<ApiKeysCard />);
    expect(await screen.findByText("CI key")).toBeInTheDocument();

    vi.mocked(useSession).mockReturnValue(createUseSessionResult());
    rerender(<ApiKeysCard />);

    expect(screen.queryByText("CI key")).not.toBeInTheDocument();
  });

  it("shows a loading skeleton while keys load", () => {
    vi.mocked(authClient.apiKey.list).mockReturnValue(new Promise(() => undefined));

    render(<ApiKeysCard />);

    expect(screen.getByTestId("api-keys-loading")).toBeInTheDocument();
  });

  it("shows the empty state when there are no keys", async () => {
    render(<ApiKeysCard />);

    await waitFor(() => expect(screen.getByText("apiKeys.empty")).toBeInTheDocument());
    expect(screen.queryByTestId("api-keys-loading")).not.toBeInTheDocument();
  });

  it("shows a retryable error instead of the empty state when loading fails", async () => {
    vi.mocked(authClient.apiKey.list).mockResolvedValue({
      data: null,
      error: { message: "Server error" },
    });
    const user = userEvent.setup();

    render(<ApiKeysCard />);

    expect(await screen.findByTestId("api-keys-error")).toBeInTheDocument();
    expect(screen.getByText("apiKeys.loadError")).toBeInTheDocument();
    expect(screen.queryByText("apiKeys.empty")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "apiKeys.retry" }));
    await waitFor(() => expect(authClient.apiKey.list).toHaveBeenCalledTimes(2));
  });

  it("renders a row per key with masked key, no-expiry badge, and never-used meta", async () => {
    vi.mocked(authClient.apiKey.list).mockResolvedValue({
      data: {
        apiKeys: [
          {
            id: "k1",
            name: "CI key",
            start: "jii_abc",
            createdAt: "2026-07-01T00:00:00.000Z",
            expiresAt: null,
            lastRequest: null,
          },
          {
            id: "k2",
            name: "Pipeline key",
            start: "jii_def",
            createdAt: "2026-07-02T00:00:00.000Z",
            expiresAt: new Date(Date.now() + 300 * DAY).toISOString(),
            lastRequest: "2026-07-10T00:00:00.000Z",
          },
        ],
        total: 2,
      },
      error: null,
    });

    render(<ApiKeysCard />);

    await waitFor(() => expect(screen.getByText("CI key")).toBeInTheDocument());
    expect(screen.getByText("Pipeline key")).toBeInTheDocument();
    expect(screen.getByText(/jii_abc/)).toBeInTheDocument();
    expect(screen.getByText(/jii_def/)).toBeInTheDocument();
    expect(screen.getByText("apiKeys.noExpiry")).toBeInTheDocument();
    expect(screen.getByText("apiKeys.expiresUntil")).toBeInTheDocument();
    expect(screen.getByText(/apiKeys\.neverUsed/)).toBeInTheDocument();
  });

  it("flags keys that expire soon or have expired", async () => {
    vi.mocked(authClient.apiKey.list).mockResolvedValue({
      data: {
        apiKeys: [
          {
            id: "k1",
            name: "Expiring key",
            start: "jii_soon",
            createdAt: "2026-07-01T00:00:00.000Z",
            expiresAt: new Date(Date.now() + 5 * DAY).toISOString(),
            lastRequest: null,
          },
          {
            id: "k2",
            name: "Dead key",
            start: "jii_dead",
            createdAt: "2026-07-01T00:00:00.000Z",
            expiresAt: new Date(Date.now() - DAY).toISOString(),
            lastRequest: null,
          },
        ],
        total: 2,
      },
      error: null,
    });

    render(<ApiKeysCard />);

    await waitFor(() => expect(screen.getByText("Expiring key")).toBeInTheDocument());
    expect(screen.getByText("apiKeys.expiresInDays")).toBeInTheDocument();
    expect(screen.getByText("apiKeys.expired")).toBeInTheDocument();
  });

  it("falls back to the prefix when a key has no stored start", async () => {
    vi.mocked(authClient.apiKey.list).mockResolvedValue({
      data: {
        apiKeys: [
          {
            id: "k1",
            name: "Prefix only",
            start: null,
            prefix: "jii_pre",
            createdAt: "2026-07-01T00:00:00.000Z",
            expiresAt: null,
            lastRequest: null,
          },
        ],
        total: 1,
      },
      error: null,
    });

    render(<ApiKeysCard />);

    await waitFor(() => expect(screen.getByText("Prefix only")).toBeInTheDocument());
    expect(screen.getByText(/jii_pre/)).toBeInTheDocument();
  });
});
