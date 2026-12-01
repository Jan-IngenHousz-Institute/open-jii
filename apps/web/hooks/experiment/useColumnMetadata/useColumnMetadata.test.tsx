import { orpc } from "@/lib/orpc";
import { createExperimentTable } from "@/test/factories";
import { server } from "@/test/msw/server";
import { act, createTestQueryClient, renderHook, waitFor } from "@/test/test-utils";
import type { QueryClient } from "@tanstack/react-query";
import { afterEach, describe, it, expect, vi } from "vitest";

import { contract } from "@repo/api/contract";

import { useColumnMetadata } from "./useColumnMetadata";

const TIME = { name: "time", type_name: "TIMESTAMP", type_text: "TIMESTAMP" };
const TEMP = { name: "temp", type_name: "DOUBLE", type_text: "DOUBLE" };

/** A store listing in the cache, as the page's freshness hook keeps it. */
function holdListing(queryClient: QueryClient, revisions: Record<string, string>) {
  queryClient.setQueryData(
    orpc.experiments.getExperimentTables.queryKey({ input: { id: "exp-1" } }),
    {
      headers: { "x-data-source": "store" },
      body: Object.entries(revisions).map(([identifier, schemaRevision]) =>
        createExperimentTable({ identifier, schemaRevision }),
      ),
    },
  );
}

describe("useColumnMetadata", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("sends complete joins as a separate metadata query and keeps incomplete drafts on the primary", async () => {
    const join = {
      tableName: "weather",
      matchColumn: "station",
      primaryTimeColumn: "timestamp",
      secondaryTimeColumn: "timestamp",
      toleranceMinutes: 5,
    };
    const spy = server.mount(contract.experiments.getExperimentTableColumns, {
      body: { columns: [] },
    });
    const { result, rerender } = renderHook(
      ({ matchColumn }) => useColumnMetadata("exp-1", "leaf", { ...join, matchColumn }),
      { initialProps: { matchColumn: "" } },
    );
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(spy.calls[0].query.join).toBeUndefined();
    rerender({ matchColumn: "station" });
    await waitFor(() => expect(spy.calls).toHaveLength(2));
    expect(spy.calls[1].query.join).toBe(JSON.stringify(join));
  });

  it("returns the table's columns", async () => {
    server.mount(contract.experiments.getExperimentTableColumns, {
      body: {
        columns: [
          { name: "time", type_name: "TIMESTAMP", type_text: "TIMESTAMP" },
          { name: "temp", type_name: "DOUBLE", type_text: "DOUBLE" },
        ],
      },
    });

    const { result } = renderHook(() => useColumnMetadata("exp-1", "readings"));

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    const names = result.current.columns.map((c) => c.name);
    expect(names).toContain("time");
    expect(names).toContain("temp");
  });

  it("returns an empty column list when the table name is undefined", async () => {
    const { result } = renderHook(() => useColumnMetadata("exp-1", undefined));

    // No fetch should fire; isLoading settles immediately.
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.columns).toEqual([]);
  });

  it("falls back to an empty list on API error", async () => {
    server.mount(contract.experiments.getExperimentTableColumns, { status: 500 });

    const { result } = renderHook(() => useColumnMetadata("exp-1", "readings"));

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.columns).toEqual([]);
  });

  it("reports isLoading=true before the request resolves", () => {
    server.mount(contract.experiments.getExperimentTableColumns, { body: { columns: [] } });

    const { result } = renderHook(() => useColumnMetadata("exp-1", "readings"));
    expect(result.current.isLoading).toBe(true);
  });

  it("asks again 15 s on while a joined answer names another revision of either table than the listing", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const queryClient = createTestQueryClient();
    holdListing(queryClient, { leaf: "leaf-2", weather: "weather-2" });
    const answers = [
      { columns: [], schemaRevisions: { leaf: "leaf-2", weather: "weather-1" } },
      { columns: [TIME], schemaRevisions: { leaf: "leaf-2", weather: "weather-2" } },
    ];
    const spy = server.mount(contract.experiments.getExperimentTableColumns, {
      body: () => answers[Math.min(spy.callCount - 1, answers.length - 1)],
    });
    const join = {
      tableName: "weather",
      matchColumn: "station",
      primaryTimeColumn: "timestamp",
      secondaryTimeColumn: "timestamp",
      toleranceMinutes: 5,
    };

    const { result } = renderHook(() => useColumnMetadata("exp-1", "leaf", join), { queryClient });
    await waitFor(() => expect(spy.callCount).toBe(1));

    await act(() => vi.advanceTimersByTimeAsync(15_000));
    await waitFor(() => expect(result.current.columns).toEqual([TIME]));
    await act(() => vi.advanceTimersByTimeAsync(10 * 60_000));
    expect(spy.callCount).toBe(2);
  });

  it("shows the previous revision's columns until the new revision's arrive", async () => {
    const queryClient = createTestQueryClient();
    holdListing(queryClient, { leaf: "leaf-1" });
    server.mount(contract.experiments.getExperimentTableColumns, {
      body: { columns: [TIME], schemaRevisions: { leaf: "leaf-1" } },
    });
    const { result } = renderHook(() => useColumnMetadata("exp-1", "leaf"), { queryClient });
    await waitFor(() => expect(result.current.columns).toEqual([TIME]));

    let release: () => void = () => undefined;
    server.mount(contract.experiments.getExperimentTableColumns, {
      body: { columns: [TIME, TEMP], schemaRevisions: { leaf: "leaf-2" } },
      unblock: new Promise<void>((resolve) => {
        release = resolve;
      }),
    });
    act(() => holdListing(queryClient, { leaf: "leaf-2" }));
    expect(result.current).toMatchObject({ columns: [TIME], isLoading: false });

    release();
    await waitFor(() => expect(result.current.columns).toEqual([TIME, TEMP]));
  });

  it("shows none of the previous table's columns while another table's load", async () => {
    server.mount(contract.experiments.getExperimentTableColumns, { body: { columns: [TIME] } });
    const { result, rerender } = renderHook(
      ({ tableName }) => useColumnMetadata("exp-1", tableName),
      { initialProps: { tableName: "leaf" } },
    );
    await waitFor(() => expect(result.current.columns).toEqual([TIME]));

    rerender({ tableName: "weather" });

    expect(result.current).toMatchObject({ columns: [], isLoading: true });
  });
});
