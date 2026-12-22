// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor, act } from "@testing-library/react";
import React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  useAllMeasurements,
  useExperimentMeasurementsOnPhone,
  useHasAnyMeasurements,
  useMeasurementCounts,
} from "~/features/recent-measurements/hooks/use-all-measurements";
import { applySettledPatchBatch } from "~/features/recent-measurements/services/measurement-list-cache";

const {
  mockGetByStatus,
  mockGetMeasurementsList,
  mockCountMeasurementsByStatus,
  mockGetMeasurementById,
} = vi.hoisted(() => ({
  mockGetByStatus: vi.fn().mockResolvedValue([]),
  mockGetMeasurementsList: vi.fn().mockResolvedValue([]),
  mockCountMeasurementsByStatus: vi
    .fn()
    .mockResolvedValue({ pending: 0, failed: 0, successful: 0 }),
  mockGetMeasurementById: vi.fn().mockResolvedValue(null),
}));

vi.mock("~/shared/db/measurements-storage", () => ({
  getMeasurementsByStatus: mockGetByStatus,
  getMeasurementsList: mockGetMeasurementsList,
  countMeasurementsByStatus: mockCountMeasurementsByStatus,
  getMeasurementById: mockGetMeasurementById,
  UNSYNCED_STATUSES: ["pending", "failed"],
}));

let queryClient: QueryClient;

function wrapper({ children }: { children: React.ReactNode }) {
  return React.createElement(QueryClientProvider, { client: queryClient }, children);
}

type StorageStatus = "pending" | "failed" | "successful";

interface ListRow {
  id: string;
  status: StorageStatus;
  experimentName: string;
  protocolName: string;
  timestamp: string;
  questions: { question_label: string; question_text: string; question_answer: string }[];
  hasComment: boolean;
}

function row(
  id: string,
  status: StorageStatus,
  timestamp: string,
  experimentName: string,
  overrides: Partial<ListRow> = {},
): ListRow {
  return {
    id,
    status,
    experimentName,
    protocolName: "proto-1",
    timestamp,
    questions: [],
    hasComment: false,
    ...overrides,
  };
}

// SQL-side filter: returns only the rows the storage call asked for.
function rowsFor(rows: ListRow[], requested: StorageStatus[]) {
  const wanted = new Set(requested);
  return rows.filter((r) => wanted.has(r.status));
}

describe("useAllMeasurements", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetByStatus.mockResolvedValue([]);
    mockGetMeasurementsList.mockResolvedValue([]);
    mockCountMeasurementsByStatus.mockResolvedValue({
      pending: 0,
      failed: 0,
      successful: 0,
    });
    queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  });

  afterEach(() => {
    queryClient.clear();
  });

  // ---------------------------------------------------------------------------
  // SQL-side filter — useAllMeasurements asks the storage layer for the exact
  // status set the active filter implies. No JS-side filtering.
  // ---------------------------------------------------------------------------

  describe("data fetching", () => {
    it("asks for failed, then waiting, then uploaded when filter is 'all'", async () => {
      renderHook(() => useAllMeasurements("all"), { wrapper });

      await waitFor(() =>
        expect(mockGetByStatus).toHaveBeenCalledWith(["failed", "pending", "successful"], {
          limit: 50,
          after: undefined,
        }),
      );
    });

    it("queries only 'successful' when filter is 'synced'", async () => {
      renderHook(() => useAllMeasurements("synced"), { wrapper });
      await waitFor(() =>
        expect(mockGetByStatus).toHaveBeenCalledWith(["successful"], expect.any(Object)),
      );
    });

    it("queries failed, then pending when filter is 'unsynced'", async () => {
      renderHook(() => useAllMeasurements("unsynced"), { wrapper });
      await waitFor(() =>
        expect(mockGetByStatus).toHaveBeenCalledWith(["failed", "pending"], expect.any(Object)),
      );
    });

    it("hands the raw storage status through to MeasurementItem (no lossy mapping)", async () => {
      mockGetByStatus.mockResolvedValueOnce([
        row("p1", "pending", "2026-01-01T11:00:00Z", "P"),
        row("f1", "failed", "2026-01-01T10:00:00Z", "F"),
        row("s1", "successful", "2026-01-01T12:00:00Z", "S"),
      ]);

      const { result } = renderHook(() => useAllMeasurements("all"), { wrapper });

      await waitFor(() => expect(result.current.measurements).toHaveLength(3));
      const byKey = new Map(result.current.measurements.map((m) => [m.key, m.status]));
      expect(byKey.get("p1")).toBe("pending");
      expect(byKey.get("f1")).toBe("failed");
      expect(byKey.get("s1")).toBe("successful");
    });

    it("preserves the SQL row order (status first, then newest)", async () => {
      // The hook does NOT re-sort; SQL ORDER BY does it. Provide rows already
      // sorted newest-first and verify they come out the same way.
      mockGetByStatus.mockResolvedValueOnce([
        row("new", "successful", "2026-01-01T12:00:00Z", "New"),
        row("old", "failed", "2026-01-01T08:00:00Z", "Old"),
      ]);

      const { result } = renderHook(() => useAllMeasurements("all"), { wrapper });

      await waitFor(() => expect(result.current.measurements).toHaveLength(2));
      expect(result.current.measurements[0].key).toBe("new");
      expect(result.current.measurements[1].key).toBe("old");
    });

    it("passes through hasComment and questions from the lean SELECT (no Zod)", async () => {
      const questions = [{ question_label: "q", question_text: "Q?", question_answer: "A" }];
      mockGetByStatus.mockResolvedValueOnce([
        row("k1", "failed", "2026-01-01T10:00:00Z", "E", { questions, hasComment: true }),
      ]);

      const { result } = renderHook(() => useAllMeasurements("all"), { wrapper });

      await waitFor(() => expect(result.current.measurements).toHaveLength(1));
      expect(result.current.measurements[0].questions).toEqual(questions);
      expect(result.current.measurements[0].hasComment).toBe(true);
    });

    it("returns an empty array when no measurements match the filter", async () => {
      const { result } = renderHook(() => useAllMeasurements("all"), { wrapper });

      await waitFor(() => expect(result.current.measurements).toEqual([]));
    });
  });

  // ---------------------------------------------------------------------------
  // filter applied at SQL level
  // ---------------------------------------------------------------------------

  describe("filter at SQL level", () => {
    beforeEach(() => {
      const fixture: ListRow[] = [
        row("p1", "pending", "2026-01-01T11:00:00Z", "Pending"),
        row("f1", "failed", "2026-01-01T10:00:00Z", "Failed"),
        row("s1", "successful", "2026-01-01T12:00:00Z", "Synced 1"),
        row("s2", "successful", "2026-01-01T08:00:00Z", "Synced 2"),
      ];
      mockGetByStatus.mockImplementation((statuses: StorageStatus[]) =>
        Promise.resolve(rowsFor(fixture, statuses)),
      );
    });

    it("returns every row when filter is 'all'", async () => {
      const { result } = renderHook(() => useAllMeasurements("all"), { wrapper });
      await waitFor(() => expect(result.current.measurements).toHaveLength(4));
    });

    it("returns only successful rows when filter is 'synced'", async () => {
      const { result } = renderHook(() => useAllMeasurements("synced"), { wrapper });
      await waitFor(() => expect(result.current.measurements).toHaveLength(2));
      expect(result.current.measurements.every((m) => m.status === "successful")).toBe(true);
    });

    it("returns pending/failed when filter is 'unsynced'", async () => {
      const { result } = renderHook(() => useAllMeasurements("unsynced"), { wrapper });
      await waitFor(() => expect(result.current.measurements).toHaveLength(2));
      const statuses = new Set(result.current.measurements.map((m) => m.status));
      expect(statuses).toEqual(new Set(["pending", "failed"]));
    });

    it("re-queries SQL when the filter prop changes (no JS-side filtering)", async () => {
      const { rerender } = renderHook(
        ({ filter }: { filter: "all" | "synced" | "unsynced" }) => useAllMeasurements(filter),
        { wrapper, initialProps: { filter: "all" } },
      );

      await waitFor(() =>
        expect(mockGetByStatus).toHaveBeenCalledWith(
          ["failed", "pending", "successful"],
          expect.any(Object),
        ),
      );

      rerender({ filter: "synced" });
      await waitFor(() =>
        expect(mockGetByStatus).toHaveBeenCalledWith(["successful"], expect.any(Object)),
      );
    });
  });

  // ---------------------------------------------------------------------------
  // counts now live in their own hooks so the heavy list screen doesn't
  // re-render on every settle tick. useAllMeasurements no longer exposes them.
  // ---------------------------------------------------------------------------

  describe("useMeasurementCounts", () => {
    it("derives synced/unsynced/total from the SQL counts query", async () => {
      mockCountMeasurementsByStatus.mockResolvedValueOnce({ pending: 3, failed: 2, successful: 7 });

      const { result } = renderHook(() => useMeasurementCounts(), { wrapper });

      await waitFor(() => expect(result.current.totalCount).toBe(12));
      expect(result.current.syncedCount).toBe(7);
      expect(result.current.unsyncedCount).toBe(5);
    });
  });

  describe("useHasAnyMeasurements", () => {
    it("is false when there are no measurements", async () => {
      const { result } = renderHook(() => useHasAnyMeasurements(), { wrapper });
      await waitFor(() => expect(result.current).toBe(false));
    });

    it("is true when any measurement exists", async () => {
      mockCountMeasurementsByStatus.mockResolvedValueOnce({ pending: 1, failed: 0, successful: 0 });

      const { result } = renderHook(() => useHasAnyMeasurements(), { wrapper });

      await waitFor(() => expect(result.current).toBe(true));
    });
  });

  // ---------------------------------------------------------------------------
  // pagination (useInfiniteQuery)
  // ---------------------------------------------------------------------------

  describe("pagination", () => {
    it("reports hasNextPage=true when the first page is full", async () => {
      mockGetByStatus.mockResolvedValueOnce(
        Array.from({ length: 50 }, (_, i) =>
          row(`k${i}`, "successful", `2026-01-01T10:00:${String(i).padStart(2, "0")}Z`, "E"),
        ),
      );

      const { result } = renderHook(() => useAllMeasurements("all"), { wrapper });

      await waitFor(() => expect(result.current.measurements).toHaveLength(50));
      expect(result.current.hasNextPage).toBe(true);
    });

    it("reports hasNextPage=false when a partial page comes back", async () => {
      mockGetByStatus.mockResolvedValueOnce(
        Array.from({ length: 17 }, (_, i) =>
          row(`k${i}`, "successful", `2026-01-01T10:00:${String(i).padStart(2, "0")}Z`, "E"),
        ),
      );

      const { result } = renderHook(() => useAllMeasurements("all"), { wrapper });

      await waitFor(() => expect(result.current.measurements).toHaveLength(17));
      expect(result.current.hasNextPage).toBe(false);
    });

    it("fetchNextPage continues behind the last loaded row", async () => {
      mockGetByStatus
        .mockResolvedValueOnce(
          Array.from({ length: 50 }, (_, i) =>
            row(`a${i}`, "successful", `2026-01-01T10:00:${String(i).padStart(2, "0")}Z`, "E"),
          ),
        )
        .mockResolvedValueOnce(
          Array.from({ length: 10 }, (_, i) =>
            row(`b${i}`, "successful", `2026-01-01T09:00:${String(i).padStart(2, "0")}Z`, "E"),
          ),
        );

      const { result } = renderHook(() => useAllMeasurements("all"), { wrapper });

      await waitFor(() => expect(result.current.measurements).toHaveLength(50));

      await act(async () => {
        await result.current.fetchNextPage();
      });

      await waitFor(() => expect(result.current.measurements).toHaveLength(60));
      expect(mockGetByStatus).toHaveBeenLastCalledWith(["failed", "pending", "successful"], {
        limit: 50,
        after: { status: "successful", timestamp: "2026-01-01T10:00:49Z", id: "a49" },
      });
    });

    describe("when loaded readings upload before the next page is asked for", () => {
      const waiting = (from: number, count: number) =>
        Array.from({ length: count }, (_, i) =>
          row(`p${from + i}`, "pending", new Date(1.8e12 - (from + i) * 1000).toISOString(), "E"),
        );
      const upload = (...ids: string[]) =>
        act(() =>
          applySettledPatchBatch(
            queryClient,
            ids.map((id) => ({ id, status: "successful" as const })),
          ),
        );
      const behindP49 = {
        limit: 50,
        after: { status: "pending", timestamp: waiting(49, 1)[0].timestamp, id: "p49" },
      };

      it.each(["all", "unsynced"] as const)(
        "still loads the waiting ones behind them in '%s'",
        async (filter) => {
          mockGetByStatus
            .mockResolvedValueOnce(waiting(0, 50))
            .mockResolvedValueOnce(waiting(50, 3));
          const { result } = renderHook(() => useAllMeasurements(filter), { wrapper });
          await waitFor(() => expect(result.current.measurements).toHaveLength(50));

          upload("p0", "p49");
          await waitFor(() =>
            expect(result.current.measurements).toHaveLength(filter === "all" ? 50 : 48),
          );
          expect(result.current.hasNextPage).toBe(true);
          await act(async () => {
            await result.current.fetchNextPage();
          });

          expect(mockGetByStatus).toHaveBeenLastCalledWith(expect.any(Array), behindP49);
          await waitFor(() =>
            expect(result.current.measurements.map((m) => m.key)).toEqual(
              expect.arrayContaining(["p50", "p51", "p52"]),
            ),
          );
        },
      );

      it("goes on by itself when the whole page has left the list", async () => {
        mockGetByStatus.mockResolvedValueOnce(waiting(0, 50)).mockResolvedValueOnce(waiting(50, 3));
        const { result } = renderHook(() => useAllMeasurements("unsynced"), { wrapper });
        await waitFor(() => expect(result.current.measurements).toHaveLength(50));

        upload(...waiting(0, 50).map((r) => r.id));

        await waitFor(() => expect(result.current.measurements).toHaveLength(3));
        expect(mockGetByStatus).toHaveBeenLastCalledWith(["failed", "pending"], behindP49);
      });
    });
  });

  describe("a failed read", () => {
    it("is an error and not an empty list, until a retry answers", async () => {
      mockGetByStatus.mockRejectedValueOnce(new Error("disk"));
      const { result } = renderHook(() => useAllMeasurements("unsynced"), { wrapper });
      expect(result.current.isLoading).toBe(true);
      await waitFor(() => expect(result.current.isError).toBe(true));

      mockGetByStatus.mockResolvedValue([row("p", "pending", "2026-01-01T10:00:00Z", "E")]);
      const seen: boolean[] = [];
      const stop = queryClient.getQueryCache().subscribe(() => seen.push(result.current.isError));
      act(() => result.current.retry());

      await waitFor(() => expect(result.current.isError).toBe(false));
      stop();
      expect(seen).not.toContain(false);
      expect(result.current.measurements).toHaveLength(1);
    });

    it("of a later page keeps what is loaded, and the retry reads those again and that page", async () => {
      const page = Array.from({ length: 50 }, (_, i) =>
        row(`a${i}`, "pending", `2026-01-01T10:00:${String(59 - i).padStart(2, "0")}Z`, "E"),
      );
      mockGetByStatus.mockResolvedValueOnce(page).mockRejectedValueOnce(new Error("disk"));
      const { result } = renderHook(() => useAllMeasurements("all"), { wrapper });
      await waitFor(() => expect(result.current.measurements).toHaveLength(50));
      await act(async () => {
        await result.current.fetchNextPage();
      });
      await waitFor(() => expect(result.current.isError).toBe(true));
      expect(result.current.measurements).toHaveLength(50);

      const failedSince = { ...page[0], status: "failed" as const };
      mockGetByStatus
        .mockResolvedValueOnce([failedSince, ...page.slice(1)])
        .mockResolvedValueOnce([row("b", "pending", "2026-01-01T09:00:00Z", "E")]);
      act(() => result.current.retry());

      await waitFor(() => expect(result.current.measurements).toHaveLength(51));
      expect(result.current.measurements[0].status).toBe("failed");
      expect(result.current.isError).toBe(false);
    });

    it("leaves the counts unknown, not zero", async () => {
      mockCountMeasurementsByStatus.mockRejectedValue(new Error("disk"));
      const { result } = renderHook(() => useMeasurementCounts(), { wrapper });
      await waitFor(() => expect(result.current.isError).toBe(true));
      expect(result.current.counts).toBeUndefined();
    });

    it("of one experiment is an error too", async () => {
      mockGetMeasurementsList.mockRejectedValue(new Error("disk"));
      const { result } = renderHook(() => useExperimentMeasurementsOnPhone("exp-1"), { wrapper });
      await waitFor(() => expect(result.current.isError).toBe(true));
    });
  });

  it("shows a row once when it settled and came back in a later page", async () => {
    mockGetByStatus
      .mockResolvedValueOnce(
        Array.from({ length: 50 }, (_, i) =>
          row(`p${i}`, "pending", `2026-01-01T10:00:${String(i).padStart(2, "0")}Z`, "E"),
        ),
      )
      .mockResolvedValueOnce([row("p3", "successful", "2026-01-01T10:00:03Z", "E")]);

    const { result } = renderHook(() => useAllMeasurements("all"), { wrapper });
    await waitFor(() => expect(result.current.measurements).toHaveLength(50));
    await act(async () => {
      await result.current.fetchNextPage();
    });

    expect(result.current.measurements).toHaveLength(50);
  });

  describe("useExperimentMeasurementsOnPhone", () => {
    it("reads one experiment, every status, newest first", async () => {
      mockGetMeasurementsList.mockResolvedValueOnce([
        row("a", "successful", "2026-01-02T10:00:00Z", "E"),
        row("b", "failed", "2026-01-01T10:00:00Z", "E"),
      ]);

      const { result } = renderHook(() => useExperimentMeasurementsOnPhone("exp-1"), { wrapper });

      await waitFor(() => expect(result.current.measurements).toHaveLength(2));
      expect(mockGetMeasurementsList).toHaveBeenCalledWith(["failed", "pending", "successful"], {
        limit: 50,
        offset: 0,
        experimentId: "exp-1",
      });
    });
  });

  // ---------------------------------------------------------------------------
  // invalidate
  // ---------------------------------------------------------------------------

  describe("invalidate", () => {
    it("invalidates everything under the measurements query key", async () => {
      const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");

      const { result } = renderHook(() => useAllMeasurements("all"), { wrapper });
      await waitFor(() => expect(result.current.measurements).toBeDefined());

      act(() => {
        result.current.invalidate();
      });

      expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ["measurements"] });
    });
  });
});
