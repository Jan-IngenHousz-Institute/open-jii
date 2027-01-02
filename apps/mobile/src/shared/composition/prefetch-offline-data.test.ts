import { QueryClient } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { prefetchOfflineData } from "./prefetch-offline-data";

const { listRelated } = vi.hoisted(() => ({ listRelated: vi.fn() }));

vi.mock("~/shared/api/list-queries", () => ({
  lists: {
    experiments: {
      listExperiments: {
        queryOptions: (options: object) => ({
          ...options,
          queryKey: ["experiments", "related"],
          queryFn: listRelated,
        }),
      },
    },
  },
}));
vi.mock("~/shared/api/orpc", () => ({ orpc: {} }));
vi.mock("~/features/auth/services/session-cache", () => ({ getCachedSession: () => null }));
vi.mock("~/shared/observability/product-events", () => ({ trackProductEvent: vi.fn() }));
vi.mock("~/shared/observability/logger", () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }),
}));

function holdNextList() {
  let release: () => void;
  const held = new Promise<unknown[]>((resolve) => {
    release = () => resolve([]);
  });
  listRelated.mockImplementationOnce(() => held);
  return () => release();
}

beforeEach(() => {
  listRelated.mockReset();
  listRelated.mockResolvedValue([]);
});

describe("prefetchOfflineData", () => {
  it("shares a run that is already going", async () => {
    const client = new QueryClient();
    const release = holdNextList();

    const first = prefetchOfflineData(client);
    const second = prefetchOfflineData(client);
    release();
    await Promise.all([first, second]);

    expect(listRelated).toHaveBeenCalledOnce();
  });

  it("runs again after the current run when asked to restart", async () => {
    const client = new QueryClient();
    const release = holdNextList();

    const first = prefetchOfflineData(client);
    const restart = prefetchOfflineData(client, undefined, { restart: true });
    release();
    await Promise.all([first, restart]);

    expect(listRelated).toHaveBeenCalledTimes(2);
  });

  it("gives each of two waiting restarts its own run", async () => {
    const client = new QueryClient();
    const release = holdNextList();

    const first = prefetchOfflineData(client);
    const restarts = [
      prefetchOfflineData(client, undefined, { restart: true }),
      prefetchOfflineData(client, undefined, { restart: true }),
    ];
    release();
    await Promise.all([first, ...restarts]);

    expect(listRelated).toHaveBeenCalledTimes(3);
  });

  it("retries a partial refill for the next account without waiting out the previous run", async () => {
    const client = new QueryClient();
    await prefetchOfflineData(client);
    await client.resetQueries();
    listRelated.mockResolvedValueOnce([{ id: "experiment-without-workbook" }]);

    await prefetchOfflineData(client, undefined, { restart: true });
    await prefetchOfflineData(client, undefined, { throttle: true });

    expect(listRelated).toHaveBeenCalledTimes(3);
  });
});
