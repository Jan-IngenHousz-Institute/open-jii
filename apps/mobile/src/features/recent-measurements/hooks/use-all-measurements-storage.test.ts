import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { readFileSync, readdirSync } from "fs";
import { resolve } from "path";
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Outbox, SettledItem } from "~/features/recent-measurements/services/outbox";
import { mountOutboxBridge } from "~/features/recent-measurements/services/outbox-to-query-cache-bridge";
import { measurements } from "~/shared/db/schema";

import { useAllMeasurements, useMeasurementCounts } from "./use-all-measurements";

const phone = vi.hoisted((): { db: unknown; reads: number } => ({ db: undefined, reads: 0 }));

vi.mock("~/shared/db/client", () => ({
  get db() {
    return phone.db;
  },
}));
vi.mock("~/shared/db/measurements-storage", async (importOriginal) => {
  const storage = await importOriginal<typeof import("~/shared/db/measurements-storage")>();
  return {
    ...storage,
    getMeasurementsByStatus: (...args: Parameters<typeof storage.getMeasurementsByStatus>) => {
      phone.reads++;
      return storage.getMeasurementsByStatus(...args);
    },
  };
});

const { markAsFailed, markAsSuccessful } = await import("~/shared/db/measurements-storage");

const DRIZZLE = resolve(__dirname, "../../../../drizzle");
let sqlite: ReturnType<typeof Database>;
let settle: (items: SettledItem[]) => void;
let unmountBridge: () => void;
let client: QueryClient;

/** `w1` is the newest, so the first page of those that wait ends with `w50`. */
function wait(count: number, status: "pending" | "failed" = "pending") {
  const prefix = status === "pending" ? "w" : "f";
  const db = drizzle(sqlite);
  phone.db = db;
  for (let i = 1; i <= count; i++) {
    db.insert(measurements)
      .values({
        id: `${prefix}${i}`,
        status,
        topic: "t",
        measurementResult: "",
        experimentName: "E",
        protocolName: "P",
        timestamp: new Date(1.8e12 - i * 1000).toISOString(),
      })
      .run();
  }
}

async function fail(id: string) {
  await markAsFailed(id, "Timeout");
  settle([{ id, status: "failed", reason: "Timeout" }]);
}

const wrapper = ({ children }: { children: React.ReactNode }) =>
  React.createElement(QueryClientProvider, { client }, children);
const open = (filter: "all" | "unsynced") =>
  renderHook(() => useAllMeasurements(filter), { wrapper });

function mount() {
  const outbox: Partial<Outbox> = {
    subscribeSettled: (listener) => {
      settle = listener;
      return () => undefined;
    },
  };
  unmountBridge = mountOutboxBridge({ outbox: outbox as Outbox, queryClient: client });
}

beforeEach(() => {
  sqlite = new Database(":memory:");
  for (const file of readdirSync(DRIZZLE)
    .filter((f) => f.endsWith(".sql"))
    .sort())
    sqlite.exec(readFileSync(resolve(DRIZZLE, file), "utf-8").replace(/-->.*breakpoint/g, ""));
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  phone.reads = 0;
  mount();
});
afterEach(() => {
  unmountBridge();
  sqlite.close();
});

describe("useAllMeasurements on the database of the phone", () => {
  it.each(["all", "unsynced"] as const)(
    "shows a reading that failed before it was loaded in '%s'",
    async (filter) => {
      wait(52);
      const { result } = open(filter);
      await waitFor(() => expect(result.current.measurements).toHaveLength(50));

      await act(() => fail("w51"));
      await waitFor(() => expect(result.current.measurements[0].key).toBe("w51"));
      await act(async () => {
        await result.current.fetchNextPage();
      });

      await waitFor(() => expect(result.current.hasNextPage).toBe(false));
      expect(new Set(result.current.measurements.map((m) => m.key)).size).toBe(52);
      expect(result.current.measurements).toHaveLength(52);
    },
  );

  it("reads the list a few times, not 50 times, when 50 of them fail", async () => {
    wait(100);
    const { result } = open("all");
    await waitFor(() => expect(result.current.measurements).toHaveLength(50));
    const before = phone.reads;

    await act(async () => {
      for (let i = 51; i <= 100; i++) await fail(`w${i}`);
    });

    await waitFor(
      () => expect(result.current.measurements.every((m) => m.status === "failed")).toBe(true),
      { timeout: 4000 },
    );
    expect(phone.reads - before).toBeLessThanOrEqual(3);
  });

  it("counts a reading it does not show only once when it fails again, or uploads", async () => {
    wait(101, "failed");
    wait(4);
    const { result } = renderHook(
      () => ({ list: useAllMeasurements("all"), counts: useMeasurementCounts().counts }),
      { wrapper },
    );
    await waitFor(() => expect(result.current.list.measurements).toHaveLength(50));
    await waitFor(() => expect(result.current.counts?.failed).toBe(101));

    for (let i = 0; i < 3; i++) {
      await act(() => fail("f80"));
      unmountBridge(); // hands over what the bridge still holds back
      mount();
      await act(() => new Promise<void>((resolve) => setTimeout(resolve, 20)));
      expect(result.current.counts).toEqual({ pending: 4, failed: 101, successful: 0 });
    }

    await act(async () => {
      await markAsSuccessful("f80");
      settle([{ id: "f80", status: "successful" }]);
    });
    await waitFor(() => expect(result.current.counts?.successful).toBe(1));
    expect(result.current.counts).toEqual({ pending: 4, failed: 100, successful: 1 });
  });

  it("does not read again for a loaded reading that fails", async () => {
    wait(52);
    const { result } = open("all");
    await waitFor(() => expect(result.current.measurements).toHaveLength(50));
    const before = phone.reads;

    await act(() => fail("w3"));

    await waitFor(() => expect(result.current.measurements[2].status).toBe("failed"));
    expect(phone.reads).toBe(before);
  });
});
