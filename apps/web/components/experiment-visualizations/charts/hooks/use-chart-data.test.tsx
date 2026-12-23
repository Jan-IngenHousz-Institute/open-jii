import {
  createExperimentDataTable,
  createFilterWidget,
  createVisualization,
} from "@/test/factories";
import type { SpyCall } from "@/test/msw/mount";
import { server } from "@/test/msw/server";
import { AllProviders, render, renderHook, screen, waitFor } from "@/test/test-utils";
import { renderHook as renderBareHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it } from "vitest";

import { contract } from "@repo/api/contract";
import type { ExperimentDataFilter } from "@repo/api/domains/experiment/data/experiment-data.schema";
import {
  MAX_DASHBOARD_FILTERS,
  MAX_READ_FILTERS,
  zExperimentDataReadBody,
} from "@repo/api/domains/experiment/data/experiment-data.schema";

import { DashboardFiltersProvider } from "../../../experiment-dashboards/dashboard-filters-context";
import { ProvidedChartRead } from "../provided-read-context";
import { CUMSUM_NEEDS_X_COLUMN, truncationOf, useChartData } from "./use-chart-data";
import { useZoomRead } from "./use-zoom-read";

/** The read a request carried in its body. */
const readOf = (call: SpyCall | undefined) => zExperimentDataReadBody.parse(call?.body);

function buildViz(columns: string[] = ["time", "temp"]) {
  return createVisualization({
    id: "viz-1",
    dataConfig: {
      tableName: "readings",
      dataSources: columns.map((columnName, index) => ({
        tableName: "readings",
        columnName,
        role: index === 0 ? "x" : "y",
      })),
    },
  });
}

describe("truncated timed reads", () => {
  const sources = buildViz(["time", "temp", "burst", "other"]).dataConfig.dataSources;
  sources[2].timedList = true;
  sources[3].timedList = true;
  sources[3].alias = "Second list";
  const scalar = { __openjii_reading_series: "", temp: 1 };
  const point = { __openjii_reading_series: "burst", __openjii_reading_time: 2 };

  it("includes temporal parents and interleaved lists in the returned window", () => {
    const start = Date.UTC(2025, 10, 27, 9);
    const data = {
      columns: [{ name: "time", type_text: "TIMESTAMP" }],
      rows: [
        { ...scalar, time: "2025-11-27 09:00:00" },
        { ...point, __openjii_reading_time: String(start + 1000) },
        { ...point, __openjii_reading_series: "other", __openjii_reading_time: start + 2000 },
        { ...scalar, time: "2025-11-27T10:01:00+01:00" },
      ],
      totalRows: 8,
      truncated: true,
    };
    expect(truncationOf(data, sources)).toEqual({
      shown: 4,
      total: 8,
      readingWindow: { from: start, to: start + 60000 },
    });
    expect(
      truncationOf({ ...data, columns: [{ name: "time", type_text: "STRING" }] }, sources),
    ).toEqual({
      shown: 4,
      total: 8,
      keptFirst: true,
      readingWindow: { from: start + 1000, to: start + 2000 },
    });
  });

  it.each(["BIGINT", "DECIMAL(18,2)", "DOUBLE"])(
    "counts numeric %s parent times in the same window as readings, ignoring null and NaN",
    (type_text) => {
      const first = Date.UTC(2000, 0, 1);
      const last = Date.UTC(10000, 0, 1) - 1;
      const data = {
        columns: [{ name: "time", type_text }],
        rows: [
          { ...scalar, time: null },
          { ...scalar, time: NaN },
          { ...scalar, time: "NaN" },
          { ...scalar, time: String(first) },
          { ...point, time: 250, __openjii_reading_time: first + 1000 },
          { ...scalar, time: last },
        ],
        totalRows: 10,
        truncated: true,
      };
      expect(truncationOf(data, sources.slice(0, 3))).toEqual({
        shown: 6,
        total: 10,
        readingWindow: { from: first, to: last },
      });
    },
  );

  it.each(["Infinity", "-Infinity"])("keeps a numeric parent with store value %s first", (time) => {
    const result = truncationOf(
      {
        columns: [{ name: "time", type_text: "DOUBLE" }],
        rows: [{ ...scalar, time }, point],
        totalRows: 10,
        truncated: true,
      },
      sources.slice(0, 3),
    );
    expect(result).toEqual({
      shown: 2,
      total: 10,
      keptFirst: true,
      readingWindow: { from: 2, to: 2 },
    });
  });

  it("skips an invalid parent timestamp when deriving the range", () => {
    const rows = [{ ...scalar, time: "invalid" }, point];
    const data = {
      columns: [{ name: "time", type_text: "DATE" }],
      rows,
      totalRows: 9,
      truncated: true,
    };
    expect(truncationOf(data, sources)?.readingWindow).toEqual({
      from: 2,
      to: 2,
    });
  });

  it("ignores an untimed parent and reports the numeric reading range without X", () => {
    const rows = [scalar, point, { ...point, __openjii_reading_time: "3.125" }];
    expect(truncationOf({ rows, totalRows: 9, truncated: true }, sources.slice(1))).toEqual({
      shown: 3,
      total: 9,
      missingSeries: ["Second list"],
      keptFirst: true,
      readingWindow: { from: 2, to: 3.125 },
    });
  });

  it("reports that only ordinary rows fit without repeating each missing list", () => {
    const data = { rows: [scalar, scalar, scalar, scalar], totalRows: 6, truncated: true };
    expect(truncationOf(data, sources)).toEqual({
      shown: 4,
      total: 6,
      readingWindow: null,
      keptFirst: true,
      noReadings: true,
    });
  });

  it("names only the missing list when equal times from two parents fill the cap", () => {
    const lists = [sources[2], sources[3], sources[3]];
    const data = {
      rows: [
        { ...point, id: 1 },
        { ...point, id: 2 },
      ],
      totalRows: 3,
      truncated: true,
    };
    expect(truncationOf(data, lists)?.missingSeries).toEqual(["Second list"]);
    expect(truncationOf({ ...data, truncated: false }, lists)).toBeUndefined();
    expect(
      truncationOf({ ...data, rows: [point, { __openjii_reading_series: "other" }] }, lists),
    ).toEqual({ shown: 2, total: 3, readingWindow: { from: 2, to: 2 } });
  });
});

describe("useChartData", () => {
  it("passes providedData straight through and skips the network", () => {
    // No mount: if the hook tried to fetch, MSW would error on an
    // unhandled request, which fails the test.
    const provided = [{ time: 1, temp: 21 }];
    const { result } = renderHook(() => useChartData(buildViz(), "exp-1", provided));

    expect(result.current).toEqual({
      rows: provided,
      isLoading: false,
      isRefreshing: false,
      error: undefined,
    });
  });

  it("reports the truncation of a read handed over ready-made", () => {
    function TruncationProbe() {
      const { truncation } = useChartData(buildViz(), "exp-1", [{ time: 1, temp: 21 }]);
      return <span>{truncation ? `${truncation.shown} of ${truncation.total}` : "whole"}</span>;
    }

    render(
      <ProvidedChartRead truncation={{ shown: 1, total: 9 }}>
        <TruncationProbe />
      </ProvidedChartRead>,
    );

    expect(screen.getByText("1 of 9")).toBeInTheDocument();
  });

  it("requests independent list points with joined columns and reports the expanded truncation", async () => {
    const rows = [
      { __openjii_reading_series: "burst", __openjii_reading_time: 1, __openjii_reading_value: 10 },
    ];
    const spy = server.mount(contract.experiments.queryExperimentData, {
      body: [
        createExperimentDataTable({ data: { columns: [], rows, totalRows: 45, truncated: true } }),
      ],
    });
    const viz = buildViz();
    viz.dataConfig.dataSources.push({
      tableName: "readings",
      columnName: "burst",
      role: "y",
      timedList: true,
    });
    viz.dataConfig.filters = [{ column: "temp", operator: "greater_than", value: 5 }];
    viz.dataConfig.join = {
      tableName: "weather",
      matchColumn: "sensor",
      primaryTimeColumn: "time",
      secondaryTimeColumn: "timestamp",
      toleranceMinutes: 5,
    };
    viz.dataConfig.dataSources.push({
      tableName: "readings",
      columnName: "second__value",
      role: "y",
    });
    const widgets = [
      createFilterWidget({
        config: { tableName: "readings", column: "sensor", operator: "equals", defaultValue: "A" },
      }),
    ];
    const { result } = renderBareHook(() => useChartData(viz, "exp-1", undefined), {
      wrapper: ({ children }) => (
        <AllProviders>
          <DashboardFiltersProvider widgets={widgets}>{children}</DashboardFiltersProvider>
        </AllProviders>
      ),
    });
    await waitFor(() => expect(result.current.rows).toEqual(rows));
    expect(readOf(spy.calls[0]).join).toEqual(viz.dataConfig.join);
    expect(readOf(spy.calls[0]).timedLists).toEqual({ columns: ["burst"], includeRows: true });
    expect(readOf(spy.calls[0]).filters).toEqual([
      ...viz.dataConfig.filters,
      { column: "sensor", operator: "equals", value: "A" },
    ]);
    expect(result.current.truncation).toEqual({
      shown: 1,
      total: 45,
      readingWindow: { from: 1, to: 1 },
      missingSeries: ["temp", "second__value"],
    });
  });

  it("returns the fetched rows when no providedData is supplied", async () => {
    const rows = [
      { time: 1, temp: 21 },
      { time: 2, temp: 22 },
    ];
    server.mount(contract.experiments.queryExperimentData, {
      body: [
        createExperimentDataTable({ data: { columns: [], rows, totalRows: 2, truncated: false } }),
      ],
    });

    const { result } = renderHook(() => useChartData(buildViz(), "exp-1", undefined));

    await waitFor(() => expect(result.current.rows).toEqual(rows));
    expect(result.current.isLoading).toBe(false);
    expect(result.current.error).toBeNull();
    expect(result.current.truncation).toBeUndefined();
  });

  it("reports how much of the read the chart holds when the backend stopped it short", async () => {
    const rows = [
      { time: 1, temp: 21 },
      { time: 2, temp: 22 },
    ];
    server.mount(contract.experiments.queryExperimentData, {
      body: [
        createExperimentDataTable({
          data: { columns: [], rows, totalRows: 553_000, truncated: true },
        }),
      ],
    });

    const { result } = renderHook(() => useChartData(buildViz(), "exp-1", undefined));

    await waitFor(() => expect(result.current.rows).toEqual(rows));
    expect(result.current.truncation).toEqual({ shown: 2, total: 553_000 });
  });

  it("falls back to an empty array when the API returns no data", async () => {
    server.mount(contract.experiments.queryExperimentData, { body: [] });

    const { result } = renderHook(() => useChartData(buildViz(), "exp-1", undefined));

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.rows).toEqual([]);
  });

  it("starts in a loading state until the request resolves", async () => {
    server.mount(contract.experiments.queryExperimentData, {
      body: [
        createExperimentDataTable({
          data: { columns: [], rows: [], totalRows: 0, truncated: false },
        }),
      ],
      delay: 100,
    });

    const { result } = renderHook(() => useChartData(buildViz(), "exp-1", undefined));
    expect(result.current.isLoading).toBe(true);

    await waitFor(() => expect(result.current.isLoading).toBe(false));
  });

  it("surfaces an error when the API responds with a failure", async () => {
    server.mount(contract.experiments.queryExperimentData, { status: 500 });

    const { result } = renderHook(() => useChartData(buildViz(), "exp-1", undefined));

    await waitFor(() => expect(result.current.error).toBeTruthy());
    expect(result.current.rows).toEqual([]);
  });

  it("masks loading and error when providedData is supplied (caller already has rows)", () => {
    server.mount(contract.experiments.queryExperimentData, { status: 500, delay: 100 });

    const { result } = renderHook(() => useChartData(buildViz(), "exp-1", [{ x: 1 }]));

    expect(result.current.isLoading).toBe(false);
    expect(result.current.error).toBeUndefined();
    expect(result.current.rows).toEqual([{ x: 1 }]);
  });

  it("filters out empty columnName draft entries from the request", async () => {
    const viz = createVisualization({
      id: "viz-1",
      dataConfig: {
        tableName: "readings",
        dataSources: [
          { tableName: "readings", columnName: "time", role: "x" },
          { tableName: "readings", columnName: "", role: "y" },
        ],
      },
    });
    const spy = server.mount(contract.experiments.queryExperimentData, {
      body: [
        createExperimentDataTable({
          data: { columns: [], rows: [], totalRows: 0, truncated: false },
        }),
      ],
    });

    renderHook(() => useChartData(viz, "exp-1", undefined));

    await waitFor(() => expect(spy.called).toBe(true));
    // The empty draft column must not leak into the API call — passing `""`
    // would invalidate the URL and the API would reject.
    expect(readOf(spy.calls[0]).columns).toBe("time");
  });

  it("forwards orderBy and asks the API to sort ascending when provided", async () => {
    const spy = server.mount(contract.experiments.queryExperimentData, {
      body: [
        createExperimentDataTable({
          data: { columns: [], rows: [], totalRows: 0, truncated: false },
        }),
      ],
    });

    renderHook(() => useChartData(buildViz(), "exp-1", undefined, { orderBy: "time" }));

    await waitFor(() => expect(spy.called).toBe(true));
    expect(readOf(spy.calls[0]).orderBy).toBe("time");
    expect(readOf(spy.calls[0]).orderDirection).toBe("ASC");
  });

  it("omits orderDirection when orderBy is not set", async () => {
    const spy = server.mount(contract.experiments.queryExperimentData, {
      body: [
        createExperimentDataTable({
          data: { columns: [], rows: [], totalRows: 0, truncated: false },
        }),
      ],
    });

    renderHook(() => useChartData(buildViz(), "exp-1", undefined));

    await waitFor(() => expect(spy.called).toBe(true));
    expect(readOf(spy.calls[0]).orderBy).toBeUndefined();
    expect(readOf(spy.calls[0]).orderDirection).toBeUndefined();
  });

  describe("aggregation pre-flight", () => {
    // Cumsum without an X column or groupBy is a SQL builder error
    // (`QueryBuilderInputError` → 400). The hook short-circuits client-side
    // so the chart can render an inline message rather than triggering a
    // global toast on every re-mount of a misconfigured chart.

    function buildCumsumViz() {
      return createVisualization({
        id: "viz-cumsum",
        dataConfig: {
          tableName: "readings",
          dataSources: [{ tableName: "readings", columnName: "value", role: "y" }],
          aggregation: {
            functions: [{ column: "value", function: "cumsum", alias: "value_cumsum_s1" }],
          },
        },
      });
    }

    it("short-circuits a cumsum config with no X column and no groupBy", async () => {
      const spy = server.mount(contract.experiments.queryExperimentData, {
        body: [createExperimentDataTable()],
      });

      const { result } = renderHook(() => useChartData(buildCumsumViz(), "exp-1", undefined));

      // Don't wait — short-circuit means *no* request goes out at all.
      await new Promise((r) => setTimeout(r, 50));

      expect(spy.called).toBe(false);
      expect(result.current.isLoading).toBe(false);
      expect(result.current.rows).toEqual([]);
      expect(result.current.error).toBeInstanceOf(Error);
      expect((result.current.error as Error).message).toBe(CUMSUM_NEEDS_X_COLUMN);
    });

    it("lets the cumsum request through when an explicit orderBy is provided", async () => {
      const spy = server.mount(contract.experiments.queryExperimentData, {
        body: [
          createExperimentDataTable({
            data: { columns: [], rows: [], totalRows: 0, truncated: false },
          }),
        ],
      });

      renderHook(() =>
        useChartData(buildCumsumViz(), "exp-1", undefined, { orderBy: "timestamp" }),
      );

      await waitFor(() => expect(spy.called).toBe(true));
    });

    it("lets the cumsum request through when a groupBy is configured", async () => {
      const viz = createVisualization({
        id: "viz-cumsum-grouped",
        dataConfig: {
          tableName: "readings",
          dataSources: [{ tableName: "readings", columnName: "value", role: "y" }],
          aggregation: {
            groupBy: [{ column: "device_id" }],
            functions: [{ column: "value", function: "cumsum", alias: "value_cumsum_s1" }],
          },
        },
      });
      const spy = server.mount(contract.experiments.queryExperimentData, {
        body: [
          createExperimentDataTable({
            data: { columns: [], rows: [], totalRows: 0, truncated: false },
          }),
        ],
      });

      renderHook(() => useChartData(viz, "exp-1", undefined));

      await waitFor(() => expect(spy.called).toBe(true));
    });
  });

  it("assembles a zoomed read the API takes from a chart saved with more filters than its share", async () => {
    const own = Array.from(
      { length: MAX_READ_FILTERS },
      (_, index): ExperimentDataFilter => ({
        column: `column_${index}`,
        operator: "equals",
        value: index,
      }),
    );
    const viz = createVisualization({
      id: "viz-1",
      dataConfig: { ...buildViz().dataConfig, filters: own },
    });
    const widgets = Array.from({ length: MAX_DASHBOARD_FILTERS }, (_, index) =>
      createFilterWidget({
        config: {
          tableName: "readings",
          column: "device_id",
          operator: "equals",
          defaultValue: `SN-${index}`,
        },
      }),
    );
    const spy = server.mount(contract.experiments.queryExperimentData, {
      body: [
        createExperimentDataTable({
          data: { columns: [], rows: [], totalRows: 0, truncated: false },
        }),
      ],
    });
    const isBucketRead = (call: SpyCall) => JSON.stringify(call.body).includes("widthBucket");

    renderBareHook(
      () => {
        const chart = useChartData(viz, "exp-1", undefined);
        return useZoomRead({
          experimentId: "exp-1",
          tableName: "readings",
          filters: chart.filters,
          xColumn: "time",
          scale: "number",
          yColumns: ["temp"],
          splitColumns: [],
          readColumns: ["time", "temp"],
          window: [0, 10],
          enabled: true,
        });
      },
      {
        wrapper: ({ children }: { children: ReactNode }) => (
          <AllProviders>
            <DashboardFiltersProvider widgets={widgets}>{children}</DashboardFiltersProvider>
          </AllProviders>
        ),
      },
    );

    await waitFor(() => expect(spy.calls.some(isBucketRead)).toBe(true));
    for (const call of spy.calls) {
      expect(zExperimentDataReadBody.safeParse(call.body).success).toBe(true);
    }
    const bucketRead = spy.calls.find(isBucketRead);
    expect(readOf(bucketRead).filters).toHaveLength(MAX_READ_FILTERS);
  });
});
