import { useExperimentVisualizationData } from "@/hooks/experiment/useExperimentVisualizationData/useExperimentVisualizationData";
import { createExperimentDataTable } from "@/test/factories";
import type { RequestSpy, SpyCall } from "@/test/msw/mount";
import { server } from "@/test/msw/server";
import { act, createTestQueryClient, renderHook, waitFor } from "@/test/test-utils";
import { QueryClient } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FRESH_FOR_MS } from "~/providers/QueryProvider";

import { contract } from "@repo/api/contract";
import {
  zExperimentDataReadBody,
  zExperimentDataResponse,
} from "@repo/api/domains/experiment/data/experiment-data.schema";

import type { AxisRange } from "../cartesian/series-reduction";
import { useZoomRead } from "./use-zoom-read";
import type { ZoomReadInput } from "./use-zoom-read";

const DAY_START = "2026-09-25T00:00:00.000Z";
const DAY_END = "2026-09-26T00:00:00.000Z";

const INPUT: ZoomReadInput = {
  experimentId: "exp-1",
  tableName: "raw_data",
  filters: [{ column: "device_id", operator: "equals", value: "d1" }],
  xColumn: "timestamp",
  scale: "time",
  yColumns: ["fluo"],
  splitColumns: ["device_id"],
  readColumns: ["timestamp", "fluo", "device_id"],
  window: undefined,
  enabled: true,
};

const FIRST_WINDOW: AxisRange = [Date.parse(DAY_START), Date.parse("2026-09-25T12:00:00.000Z")];
const NEXT_WINDOW: AxisRange = [Date.parse("2026-09-25T06:00:00.000Z"), Date.parse(DAY_END)];

function table(rows: Record<string, unknown>[], truncated = false) {
  return [
    createExperimentDataTable({
      data: { columns: [], rows, totalRows: rows.length, truncated },
    }),
  ];
}

function readOf(call: SpyCall) {
  return zExperimentDataReadBody.parse(call.body);
}

function aggregationOf(call: SpyCall) {
  return readOf(call).aggregation;
}

function answer(bucketCounts: number[]) {
  return (call: SpyCall) => {
    const aggregation = aggregationOf(call);
    if (aggregation?.groupBy) {
      return table(
        bucketCounts.map((count, i) => ({
          timestamp_bucket: String(i),
          device_id: "d1",
          x_from: `2026-09-25T0${i}:00:00.000Z`,
          x_to: `2026-09-25T0${i}:30:00.000Z`,
          y0_low: String(i),
          y0_high: String(i + 10),
          rows: String(count),
        })),
      );
    }
    if (aggregation) {
      return table([{ x_from: DAY_START, x_to: DAY_END }]);
    }
    return table([{ timestamp: "2026-09-25T01:00:00.000Z", fluo: "0.4", device_id: "d1" }]);
  };
}

/** Two full buckets whose every series cell names its column, function and bucket. */
function namedSeriesAnswer(call: SpyCall) {
  return table(namedBuckets(call));
}

function namedBuckets(call: SpyCall): Record<string, unknown>[] {
  const aggregation = aggregationOf(call);
  if (!aggregation?.groupBy) {
    return [{ x_from: DAY_START, x_to: DAY_END }];
  }
  const series = (aggregation.functions ?? []).filter((item) => item.alias?.startsWith("y"));
  const cells = (bucket: number): [string, string][] =>
    series.map((item) => [item.alias ?? "", `${item.column}:${item.function}:${bucket}`]);
  return [0, 1].map((bucket) => ({
    timestamp_bucket: String(bucket),
    device_id: "d1",
    x_from: `2026-09-25T0${bucket}:00:00.000Z`,
    x_to: `2026-09-25T0${bucket}:30:00.000Z`,
    rows: "150000",
    ...Object.fromEntries(cells(bucket)),
  }));
}

/** `namedSeriesAnswer` for a window holding more rows, so the two drawings tell apart. */
function busierAnswer(call: SpyCall) {
  return table(namedBuckets(call).map((bucket) => ({ ...bucket, rows: "200000" })));
}

/** Whether a bucket read carries the 24th series onward, the second run of a wide chart. */
function isLaterRun(call: SpyCall) {
  return (aggregationOf(call)?.functions ?? []).some((item) => item.alias === "y23_low");
}

function bucketCallsOf(spy: RequestSpy) {
  return spy.calls.filter((call) => aggregationOf(call)?.groupBy !== undefined);
}

function seriesNamed(count: number) {
  return Array.from({ length: count }, (_, index) => `series_${index}`);
}

const clients: QueryClient[] = [];

/** A client with the app's own query defaults, so a failed read waits and retries as it does live. */
function appQueryClient() {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: FRESH_FOR_MS } } });
  clients.push(client);
  return client;
}

/** What one read of every series would draw from `namedSeriesAnswer`'s buckets. */
function namedSeriesRows(yColumns: string[]) {
  const cells = (bucket: number, fn: string) =>
    Object.fromEntries(yColumns.map((column) => [column, `${column}:${fn}:${bucket}`]));
  return [0, 1].flatMap((bucket) => [
    { device_id: "d1", ...cells(bucket, "min"), timestamp: `2026-09-25T0${bucket}:00:00.000Z` },
    { device_id: "d1", ...cells(bucket, "max"), timestamp: `2026-09-25T0${bucket}:30:00.000Z` },
  ]);
}

describe("useZoomRead", () => {
  afterEach(() => {
    vi.useRealTimers();
    for (const client of clients.splice(0)) client.clear();
  });

  it("keeps relative filters on extent, bucket and row reads and refreshes them on revisit", async () => {
    const spy = server.mount(contract.experiments.queryExperimentData, {
      body: answer([300, 200]),
    });
    const client = createTestQueryClient();
    client.setDefaultOptions({ queries: { gcTime: Infinity, retry: false } });
    const relative = {
      column: "timestamp",
      operator: "between" as const,
      value: { last: 24 as const, unit: "hours" as const },
    };
    const useRead = () => useZoomRead({ ...INPUT, filters: [relative] });
    const first = renderHook(useRead, { queryClient: client });
    await waitFor(() => expect(first.result.current.isBucketed).toBe(false));
    await waitFor(() => expect(spy.calls.some((call) => !aggregationOf(call))).toBe(true));
    const initialCount = spy.callCount;
    first.unmount();
    const second = renderHook(useRead, { queryClient: client });
    await waitFor(() => expect(spy.callCount).toBeGreaterThan(initialCount));
    await waitFor(() => expect(second.result.current.rows).toBeDefined());
    for (const call of spy.calls) expect(readOf(call).filters).toContainEqual(relative);
    second.unmount();
    client.clear();
  });
  it("draws the whole series from buckets when it is longer than one read", async () => {
    const spy = server.mount(contract.experiments.queryExperimentData, {
      body: answer([150_000, 100_000]),
    });

    const { result } = renderHook(() => useZoomRead(INPUT));

    await waitFor(() => expect(result.current.rows).toBeDefined());
    expect(result.current.isBucketed).toBe(true);
    expect(result.current.total).toBe(250_000);
    expect(result.current.rows).toEqual([
      { device_id: "d1", fluo: "0", timestamp: "2026-09-25T00:00:00.000Z" },
      { device_id: "d1", fluo: "10", timestamp: "2026-09-25T00:30:00.000Z" },
      { device_id: "d1", fluo: "1", timestamp: "2026-09-25T01:00:00.000Z" },
      { device_id: "d1", fluo: "11", timestamp: "2026-09-25T01:30:00.000Z" },
    ]);

    const bucketCall = spy.calls.find((call) => aggregationOf(call)?.groupBy !== undefined);
    if (!bucketCall) {
      throw new Error("No bucket read was made");
    }
    const bucket = aggregationOf(bucketCall)?.groupBy?.[0];
    expect(bucket?.widthBucket).toEqual({
      origin: Date.parse(DAY_START),
      width: (Date.parse(DAY_END) - Date.parse(DAY_START)) / 2_000,
      scale: "time",
    });
    expect(readOf(bucketCall).filters).toEqual([
      { column: "device_id", operator: "equals", value: "d1" },
      { column: "timestamp", operator: "greater_than_or_equal", value: DAY_START },
    ]);
  });

  it("keeps a window denser than the plot's pixels in buckets, though one read could hold it", async () => {
    const spy = server.mount(contract.experiments.queryExperimentData, {
      body: answer([3_000, 2_000]),
    });

    const { result } = renderHook(() => useZoomRead(INPUT));

    await waitFor(() => expect(result.current.rows).toBeDefined());
    expect(result.current.isBucketed).toBe(true);
    expect(result.current.total).toBe(5_000);
    expect(spy.calls.every((call) => aggregationOf(call) !== undefined)).toBe(true);
  });

  it("reads the window's rows whole once they fit in one read", async () => {
    server.mount(contract.experiments.queryExperimentData, { body: answer([300, 200]) });

    const { result } = renderHook(() =>
      useZoomRead({
        ...INPUT,
        window: [Date.parse("2026-09-25T01:00:00Z"), Date.parse("2026-09-25T02:00:00Z")],
      }),
    );

    await waitFor(() =>
      expect(result.current.rows).toEqual([
        { timestamp: "2026-09-25T01:00:00.000Z", fluo: "0.4", device_id: "d1" },
      ]),
    );
    expect(result.current.isBucketed).toBe(false);
    expect(result.current.total).toBe(500);
  });

  it("buckets a numeric axis from its true extent", async () => {
    const spy = server.mount(contract.experiments.queryExperimentData, {
      body: (call: SpyCall) =>
        aggregationOf(call)?.groupBy ? table([]) : table([{ x_from: "0.5", x_to: "100.5" }]),
    });

    renderHook(() => useZoomRead({ ...INPUT, xColumn: "depth", scale: "number" }));

    await waitFor(() =>
      expect(spy.calls.some((call) => aggregationOf(call)?.groupBy !== undefined)).toBe(true),
    );
    const bucketCall = spy.calls.find((call) => aggregationOf(call)?.groupBy !== undefined);
    if (!bucketCall) {
      throw new Error("No bucket read was made");
    }
    expect(aggregationOf(bucketCall)?.groupBy?.[0]?.widthBucket).toEqual({
      origin: 0.5,
      width: 100 / 2_000,
      scale: "number",
    });
  });

  it.each([
    { found: "no rows", rows: [] },
    { found: "no x value", rows: [{ x_from: null, x_to: null }] },
  ])(
    "says no rows will come, reading nothing more, once the extent finds $found",
    async ({ rows }) => {
      const spy = server.mount(contract.experiments.queryExperimentData, { body: table(rows) });

      const { result } = renderHook(() => useZoomRead(INPUT));

      await waitFor(() => expect(result.current.hasNoRange).toBe(true));
      expect(result.current.rows).toBeUndefined();
      expect(result.current.error).toBeNull();
      expect(spy.callCount).toBe(1);
    },
  );

  it("drops the previous filters' drawing once new filters leave the extent without a range", async () => {
    const matchesNothing = { column: "device_id", operator: "equals" as const, value: "none" };
    server.mount(contract.experiments.queryExperimentData, {
      body: (call: SpyCall) =>
        readOf(call).filters?.some((filter) => filter.value === "none")
          ? table([{ x_from: null, x_to: null }])
          : answer([150_000, 100_000])(call),
    });
    const { result, rerender } = renderHook(
      (filters: ZoomReadInput["filters"]) => useZoomRead({ ...INPUT, filters }),
      { initialProps: INPUT.filters },
    );
    await waitFor(() => expect(result.current.isBucketed).toBe(true));

    rerender([matchesNothing]);

    await waitFor(() => expect(result.current.hasNoRange).toBe(true));
    expect(result.current.rows).toBeUndefined();
  });

  it("reports no earlier failure of the unfiltered rows once filters leave the extent without a range", async () => {
    const client = createTestQueryClient();
    clients.push(client);
    server.mount(contract.experiments.queryExperimentData, { status: 400 });
    const unfiltered = renderHook(
      () =>
        useExperimentVisualizationData(INPUT.experimentId, {
          tableName: INPUT.tableName,
          columns: INPUT.readColumns,
          orderBy: INPUT.xColumn,
          orderDirection: "ASC",
        }),
      { queryClient: client },
    );
    await waitFor(() => expect(unfiltered.result.current.error).toBeInstanceOf(Error));
    unfiltered.unmount();
    const matchesNothing = { column: "device_id", operator: "equals" as const, value: "none" };
    server.mount(contract.experiments.queryExperimentData, {
      body: table([{ x_from: null, x_to: null }]),
    });

    const { result } = renderHook(() => useZoomRead({ ...INPUT, filters: [matchesNothing] }), {
      queryClient: client,
    });

    await waitFor(() => expect(result.current.hasNoRange).toBe(true));
    expect(result.current.error).toBeNull();
  });

  it("reads the rows of a series whose every row shares one x value", async () => {
    const row = { timestamp: DAY_START, fluo: "0.4", device_id: "d1" };
    const spy = server.mount(contract.experiments.queryExperimentData, {
      body: (call: SpyCall) => {
        const aggregation = aggregationOf(call);
        if (aggregation?.groupBy) {
          return table([
            {
              timestamp_bucket: "0",
              device_id: "d1",
              x_from: DAY_START,
              x_to: DAY_START,
              y0_low: "0.4",
              y0_high: "0.4",
              rows: "3",
            },
          ]);
        }
        return aggregation
          ? table([{ x_from: DAY_START, x_to: DAY_START }])
          : table([row, row, row]);
      },
    });

    const { result } = renderHook(() => useZoomRead(INPUT));

    await waitFor(() => expect(result.current.rows).toEqual([row, row, row]));
    expect(result.current.isBucketed).toBe(false);
    for (const call of spy.calls) {
      expect(zExperimentDataReadBody.safeParse(call.body).success).toBe(true);
    }
  });

  it("keeps a shared x value finer than a millisecond, which the extent reports to the millisecond", async () => {
    // The rows sit at .123456; the extent reports .123, so an upper bound there cuts them.
    const at = "2026-09-25T00:00:00.123Z";
    const row = { timestamp: at, fluo: "0.4", device_id: "d1" };
    const isCutToTheMillisecond = (call: SpyCall) =>
      readOf(call).filters?.some(
        (filter) => filter.column === "timestamp" && filter.operator === "between",
      ) === true;
    server.mount(contract.experiments.queryExperimentData, {
      body: (call: SpyCall) => {
        const aggregation = aggregationOf(call);
        if (!aggregation?.groupBy && aggregation) {
          return table([{ x_from: at, x_to: at }]);
        }
        if (isCutToTheMillisecond(call)) {
          return table([]);
        }
        return aggregation
          ? table([{ timestamp_bucket: "0", device_id: "d1", x_from: at, x_to: at, rows: "1" }])
          : table([row]);
      },
    });

    const { result } = renderHook(() => useZoomRead(INPUT));

    await waitFor(() => expect(result.current.rows).toEqual([row]));
  });

  it("neither counts nor draws the rows with no x value", async () => {
    // Both sources bucket a null x as a null bucket, which only a condition on x keeps out.
    const nullBucket = {
      timestamp_bucket: null,
      device_id: "d1",
      x_from: null,
      x_to: null,
      y0_low: "7",
      y0_high: "9",
      rows: "5000",
    };
    const hasXCondition = (call: SpyCall) =>
      readOf(call).filters?.some((filter) => filter.column === "timestamp") === true;
    server.mount(contract.experiments.queryExperimentData, {
      body: (call: SpyCall) => {
        const answered = answer([150_000, 100_000])(call);
        const isBucketRead = aggregationOf(call)?.groupBy !== undefined;
        const rows = answered[0]?.data?.rows ?? [];
        return isBucketRead && !hasXCondition(call) ? table([...rows, nullBucket]) : answered;
      },
    });

    const { result } = renderHook(() => useZoomRead(INPUT));

    await waitFor(() => expect(result.current.total).toBeDefined());
    expect(result.current.total).toBe(250_000);
    expect(result.current.rows?.map((row) => row.timestamp)).not.toContain(null);
  });

  it("waits for a new window's counts before reading its rows whole", async () => {
    const narrow: [number, number] = [
      Date.parse("2026-09-25T01:00:00Z"),
      Date.parse("2026-09-25T02:00:00Z"),
    ];
    const wide: [number, number] = [Date.parse(DAY_START), Date.parse(DAY_END)];
    const wideStart = new Date(wide[0]).toISOString();
    const isWide = (call: SpyCall) => JSON.stringify(readOf(call).filters).includes(wideStart);

    const spy = server.mount(contract.experiments.queryExperimentData, {
      delay: 50,
      body: (call: SpyCall) => {
        const aggregation = aggregationOf(call);
        if (aggregation?.groupBy) {
          return answer(isWide(call) ? [150_000, 100_000] : [300, 200])(call);
        }
        return answer([])(call);
      },
    });

    const { result, rerender } = renderHook(
      (window: [number, number]) => useZoomRead({ ...INPUT, window }),
      { initialProps: narrow },
    );
    await waitFor(() => expect(result.current.isBucketed).toBe(false));
    await waitFor(() => expect(result.current.rows).toHaveLength(1));

    rerender(wide);
    await waitFor(() => expect(result.current.total).toBe(250_000));

    const wideRowReads = spy.calls.filter((call) => !aggregationOf(call) && isWide(call));
    expect(wideRowReads).toHaveLength(0);
    expect(result.current.isBucketed).toBe(true);
  });

  // The line and area editors set no maximum, so 100 stands for a chart past any one read.
  it.each([
    { series: 23, bucketReads: 1 },
    { series: 24, bucketReads: 2 },
    { series: 100, bucketReads: 5 },
  ])(
    "draws $series series from $bucketReads bucket reads the API accepts, as one read would",
    async ({ series, bucketReads }) => {
      const yColumns = seriesNamed(series);
      const spy = server.mount(contract.experiments.queryExperimentData, {
        body: namedSeriesAnswer,
      });

      const { result } = renderHook(() => useZoomRead({ ...INPUT, yColumns }));

      await waitFor(() => expect(result.current.rows).toEqual(namedSeriesRows(yColumns)));
      for (const call of spy.calls) {
        expect(zExperimentDataReadBody.safeParse(call.body).success).toBe(true);
      }
      const bucketCalls = spy.calls.filter((call) => aggregationOf(call)?.groupBy !== undefined);
      expect(bucketCalls).toHaveLength(bucketReads);
      for (const call of bucketCalls) {
        expect(aggregationOf(call)?.groupBy).toEqual(aggregationOf(bucketCalls[0])?.groupBy);
        expect(readOf(call).filters).toEqual(readOf(bucketCalls[0]).filters);
      }
      expect(result.current.total).toBe(300_000);
      expect(result.current.isBucketed).toBe(true);
    },
  );

  it.each([
    { series: 1, bucketReads: 1 },
    { series: 23, bucketReads: 1 },
    { series: 24, bucketReads: 2 },
  ])(
    "keeps the previous window's $series series drawn while the next window's buckets load",
    async ({ series, bucketReads }) => {
      const yColumns = seriesNamed(series);
      server.mount(contract.experiments.queryExperimentData, { body: namedSeriesAnswer });
      const { result, rerender } = renderHook(
        (window: AxisRange) => useZoomRead({ ...INPUT, yColumns, window }),
        { initialProps: FIRST_WINDOW, queryClient: appQueryClient() },
      );
      await waitFor(() => expect(result.current.rows).toEqual(namedSeriesRows(yColumns)));

      let reply: () => void = () => undefined;
      const next = server.mount(contract.experiments.queryExperimentData, {
        body: busierAnswer,
        unblock: new Promise<void>((resolve) => {
          reply = resolve;
        }),
      });
      rerender(NEXT_WINDOW);
      await waitFor(() => expect(bucketCallsOf(next)).toHaveLength(bucketReads));

      expect(result.current.rows).toEqual(namedSeriesRows(yColumns));
      expect(result.current.total).toBe(300_000);

      reply();
      await waitFor(() => expect(result.current.total).toBe(400_000));
      expect(result.current.rows).toEqual(namedSeriesRows(yColumns));
    },
  );

  it("reads every run again when a series joins the chart, rather than reusing a cached run", async () => {
    const spy = server.mount(contract.experiments.queryExperimentData, {
      body: namedSeriesAnswer,
    });
    const { result, rerender } = renderHook(
      (yColumns: string[]) => useZoomRead({ ...INPUT, yColumns }),
      { initialProps: seriesNamed(23), queryClient: appQueryClient() },
    );
    await waitFor(() => expect(result.current.rows).toEqual(namedSeriesRows(seriesNamed(23))));
    const earlierReads = bucketCallsOf(spy).length;

    rerender(seriesNamed(24));

    await waitFor(() => expect(result.current.rows).toEqual(namedSeriesRows(seriesNamed(24))));
    expect(bucketCallsOf(spy).length - earlierReads).toBe(2);
  });

  it.each([
    {
      disagreement: "a row landed between the runs",
      change: (bucket: Record<string, unknown>) => ({ ...bucket, rows: "200001" }),
    },
    {
      disagreement: "a bucket's last value moved",
      change: (bucket: Record<string, unknown>) => ({
        ...bucket,
        x_to: "2026-09-25T00:45:00.000Z",
      }),
    },
    {
      disagreement: "only one run holds a bucket",
      change: (bucket: Record<string, unknown>) => ({ ...bucket, timestamp_bucket: "7" }),
    },
  ])(
    "asks again when the runs disagree because $disagreement, drawing the previous window meanwhile",
    async ({ change }) => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      const yColumns = seriesNamed(24);
      const client = appQueryClient();
      server.mount(contract.experiments.queryExperimentData, { body: namedSeriesAnswer });
      const { result, rerender } = renderHook(
        (window: AxisRange) => useZoomRead({ ...INPUT, yColumns, window }),
        { initialProps: FIRST_WINDOW, queryClient: client },
      );
      await waitFor(() => expect(result.current.rows).toEqual(namedSeriesRows(yColumns)));

      let laterRunAnswers = 0;
      const next = server.mount(contract.experiments.queryExperimentData, {
        body: (call: SpyCall) => {
          const buckets = namedBuckets(call).map((bucket) => ({ ...bucket, rows: "200000" }));
          if (isLaterRun(call)) {
            laterRunAnswers += 1;
          }
          const isFirstLaterAnswer = isLaterRun(call) && laterRunAnswers === 1;
          const answered = isFirstLaterAnswer
            ? buckets.map((bucket, index) => (index === 0 ? change(bucket) : bucket))
            : buckets;
          return table(answered);
        },
      });
      rerender(NEXT_WINDOW);
      const failedAttempts = () =>
        Math.max(
          ...client
            .getQueryCache()
            .getAll()
            .map((query) => query.state.fetchFailureCount),
        );
      await waitFor(() => expect(failedAttempts()).toBe(1));

      expect(result.current.rows).toEqual(namedSeriesRows(yColumns));
      expect(result.current.total).toBe(300_000);
      expect(result.current.error).toBeNull();

      await act(() => vi.advanceTimersByTimeAsync(1_000));
      await waitFor(() => expect(result.current.total).toBe(400_000));
      expect(result.current.rows).toEqual(namedSeriesRows(yColumns));
      expect(bucketCallsOf(next)).toHaveLength(4);
    },
  );

  it("hangs up a window's runs once the chart has zoomed past it", async () => {
    const yColumns = seriesNamed(100);
    server.mount(contract.experiments.queryExperimentData, { body: namedSeriesAnswer });
    const { result, rerender } = renderHook(
      (window: AxisRange) => useZoomRead({ ...INPUT, yColumns, window }),
      { initialProps: FIRST_WINDOW, queryClient: appQueryClient() },
    );
    await waitFor(() => expect(result.current.rows).toEqual(namedSeriesRows(yColumns)));

    const held = server.mount(contract.experiments.queryExperimentData, {
      body: namedSeriesAnswer,
      delay: "infinite",
    });
    rerender(NEXT_WINDOW);
    await waitFor(() => expect(bucketCallsOf(held)).toHaveLength(5));
    rerender(FIRST_WINDOW);

    await waitFor(() =>
      expect(bucketCallsOf(held).map((call) => call.signal.aborted)).toEqual(Array(5).fill(true)),
    );
    expect(result.current.rows).toEqual(namedSeriesRows(yColumns));
  });

  it("fails the read when the runs still disagree after the retries", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const spy = server.mount(contract.experiments.queryExperimentData, {
      body: (call: SpyCall) =>
        table(
          namedBuckets(call).map((bucket) =>
            isLaterRun(call) ? { ...bucket, rows: "150001" } : bucket,
          ),
        ),
    });

    const { result } = renderHook(() => useZoomRead({ ...INPUT, yColumns: seriesNamed(24) }), {
      queryClient: appQueryClient(),
    });

    for (const [attempt, wait] of [1_000, 2_000, 4_000].entries()) {
      await waitFor(() => expect(bucketCallsOf(spy)).toHaveLength(2 * (attempt + 1)));
      await act(() => vi.advanceTimersByTimeAsync(wait));
    }
    await waitFor(() => expect(result.current.error).toBeInstanceOf(Error));
    expect(result.current.rows).toBeUndefined();
    expect(bucketCallsOf(spy)).toHaveLength(8);
  });

  it("marks the merged read truncated when any run was cut short", async () => {
    const client = appQueryClient();
    server.mount(contract.experiments.queryExperimentData, {
      body: (call: SpyCall) => table(namedBuckets(call), isLaterRun(call)),
    });
    const yColumns = seriesNamed(24);

    const { result } = renderHook(() => useZoomRead({ ...INPUT, yColumns }), {
      queryClient: client,
    });

    await waitFor(() => expect(result.current.rows).toEqual(namedSeriesRows(yColumns)));
    const merged = client
      .getQueryCache()
      .findAll({ predicate: (query) => JSON.stringify(query.queryKey).includes("y23_low") })[0]
      ?.state.data;
    const read = zExperimentDataResponse.parse(merged)[0]?.data;
    expect(read?.rows.map((row) => [row.y0_low, row.y23_low])).toEqual([
      ["series_0:min:0", "series_23:min:0"],
      ["series_0:min:1", "series_23:min:1"],
    ]);
    expect(read?.truncated).toBe(true);
  });

  it("says some of the drawing is missing, without counting buckets as rows, when agreeing runs were cut short", async () => {
    server.mount(contract.experiments.queryExperimentData, {
      body: (call: SpyCall) => {
        const rows = namedBuckets(call);
        const isBucketRead = aggregationOf(call)?.groupBy !== undefined;
        return [
          createExperimentDataTable({
            data: { columns: [], rows, totalRows: isBucketRead ? 3 : 1, truncated: isBucketRead },
          }),
        ];
      },
    });
    const yColumns = seriesNamed(24);

    const { result } = renderHook(() => useZoomRead({ ...INPUT, yColumns }), {
      queryClient: appQueryClient(),
    });

    await waitFor(() => expect(result.current.rows).toEqual(namedSeriesRows(yColumns)));
    expect(result.current.isPartial).toBe(true);
    expect(result.current.truncation).toBeUndefined();
  });

  it("counts the rows of a window's read that was cut short", async () => {
    server.mount(contract.experiments.queryExperimentData, {
      body: (call: SpyCall) => {
        const aggregation = aggregationOf(call);
        if (aggregation) {
          return answer([300, 200])(call);
        }
        const rows = [{ timestamp: "2026-09-25T01:00:00.000Z", fluo: "0.4", device_id: "d1" }];
        return [
          createExperimentDataTable({
            data: { columns: [], rows, totalRows: 900, truncated: true },
          }),
        ];
      },
    });

    const { result } = renderHook(() => useZoomRead({ ...INPUT, window: FIRST_WINDOW }));

    await waitFor(() => expect(result.current.isBucketed).toBe(false));
    await waitFor(() => expect(result.current.truncation).toEqual({ shown: 1, total: 900 }));
    expect(result.current.isPartial).toBe(false);
  });

  it("draws no earlier window under new series names while the new series load", async () => {
    server.mount(contract.experiments.queryExperimentData, { body: namedSeriesAnswer });
    const { result, rerender } = renderHook(
      (yColumns: string[]) => useZoomRead({ ...INPUT, yColumns, window: FIRST_WINDOW }),
      { initialProps: seriesNamed(24), queryClient: appQueryClient() },
    );
    await waitFor(() => expect(result.current.rows).toEqual(namedSeriesRows(seriesNamed(24))));

    let reply: () => void = () => undefined;
    const next = server.mount(contract.experiments.queryExperimentData, {
      body: namedSeriesAnswer,
      unblock: new Promise<void>((resolve) => {
        reply = resolve;
      }),
    });
    const reversed = seriesNamed(24).reverse();
    rerender(reversed);
    await waitFor(() => expect(bucketCallsOf(next)).toHaveLength(2));

    expect(result.current.rows).toBeUndefined();

    reply();
    await waitFor(() => expect(result.current.rows).toEqual(namedSeriesRows(reversed)));
  });

  it("sends a ten-series chart's reads by POST, with nothing but the experiment id in the URL", async () => {
    const yColumns = Array.from({ length: 10 }, (_, index) => `series_${index}`);
    const spy = server.mount(contract.experiments.queryExperimentData, {
      body: answer([150_000, 100_000]),
    });

    renderHook(() => useZoomRead({ ...INPUT, yColumns }));

    await waitFor(() =>
      expect(spy.calls.some((call) => aggregationOf(call)?.groupBy !== undefined)).toBe(true),
    );
    for (const call of spy.calls) {
      const url = new URL(call.url);
      expect(url.pathname).toBe("/api/v1/experiments/exp-1/data/query");
      expect(url.search).toBe("");
    }
    const bucketCall = spy.calls.find((call) => aggregationOf(call)?.groupBy !== undefined);
    expect(bucketCall && aggregationOf(bucketCall)?.functions).toHaveLength(23);
  });

  it("reads nothing while disabled", () => {
    const spy = server.mount(contract.experiments.queryExperimentData, { body: answer([1]) });

    const { result } = renderHook(() => useZoomRead({ ...INPUT, enabled: false }));

    expect(result.current.rows).toBeUndefined();
    expect(spy.callCount).toBe(0);
  });
});
