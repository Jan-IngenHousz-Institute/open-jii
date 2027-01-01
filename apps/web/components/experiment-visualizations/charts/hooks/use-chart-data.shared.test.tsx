import { experimentVisualizationIndexOptions } from "@/hooks/experiment/useExperimentVisualizationIndex/useExperimentVisualizationIndex";
import {
  createExperimentDataTable,
  createVisualization,
  createVisualizationWidget,
} from "@/test/factories";
import type { SpyCall } from "@/test/msw/mount";
import { server } from "@/test/msw/server";
import { AllProviders, createTestQueryClient } from "@/test/test-utils";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it } from "vitest";

import { contract } from "@repo/api/contract";
import { zExperimentDataReadBody } from "@repo/api/domains/experiment/data/experiment-data.schema";
import type {
  ExperimentChartDataConfig,
  ExperimentRole,
  ExperimentVisualization,
} from "@repo/api/domains/experiment/visualizations/experiment-visualizations.schema";

import { DashboardFiltersProvider } from "../../../experiment-dashboards/dashboard-filters-context";
import { DashboardSharedReadsProvider } from "../../../experiment-dashboards/dashboard-shared-reads-context";
import { useChartData } from "./use-chart-data";

/** The read a request carried in its body. */
const readOf = (call: SpyCall | undefined) => zExperimentDataReadBody.parse(call?.body);

const EXPERIMENT_ID = "exp-1";

function viz(
  id: string,
  sources: [ExperimentRole, string][],
  rest: Partial<Pick<ExperimentChartDataConfig, "aggregation" | "join">> = {},
): ExperimentVisualization {
  return createVisualization({
    id,
    experimentId: EXPERIMENT_ID,
    dataConfig: {
      tableName: "macro",
      dataSources: sources.map(([role, columnName]) => ({ tableName: "macro", columnName, role })),
      ...rest,
    },
  });
}

// The table list answers at once and empty, so every table counts as small, unless a test holds it.
function dashboardWrapper(
  index: ExperimentVisualization[],
  { holdTableList = false }: { holdTableList?: boolean } = {},
) {
  server.mount(contract.experiments.getExperimentTables, {
    body: [],
    delay: holdTableList ? "infinite" : undefined,
  });
  const queryClient = createTestQueryClient();
  queryClient.setQueryData(experimentVisualizationIndexOptions(EXPERIMENT_ID).queryKey, index);
  const widgets = index.map((item) =>
    createVisualizationWidget({
      config: { visualizationId: item.id, showTitle: true, showDescription: false },
    }),
  );
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <AllProviders queryClient={queryClient}>
        <DashboardFiltersProvider widgets={widgets}>
          <DashboardSharedReadsProvider experimentId={EXPERIMENT_ID} widgets={widgets}>
            {children}
          </DashboardSharedReadsProvider>
        </DashboardFiltersProvider>
      </AllProviders>
    );
  };
}

// Ordered by timestamp, as the shared read asks; channel is out of order on purpose.
const rows = [
  { timestamp: "2024-01-01T00:00:00Z", f0: 1, channel: "b" },
  { timestamp: "2024-01-01T01:00:00Z", f0: 2, channel: "a" },
  { timestamp: "2024-01-01T02:00:00Z", f0: 3, channel: "c" },
];

function mountRows() {
  return server.mount(contract.experiments.queryExperimentData, {
    body: [
      createExperimentDataTable({
        data: {
          columns: [
            { name: "timestamp", type_name: "TIMESTAMP", type_text: "TIMESTAMP" },
            { name: "f0", type_name: "DOUBLE", type_text: "DOUBLE" },
            { name: "channel", type_name: "STRING", type_text: "STRING" },
          ],
          rows,
          totalRows: rows.length,
          truncated: false,
        },
      }),
    ],
  });
}

describe("useChartData on a dashboard", () => {
  it("keeps list expansion out of the dashboard shared scalar read", async () => {
    const list = viz("list", [["y", "burst"]]);
    list.dataConfig.dataSources[0].timedList = true;
    const scalar = viz("scalar", [
      ["x", "timestamp"],
      ["y", "f0"],
    ]);
    const wrapper = dashboardWrapper([list, scalar]);
    const spy = mountRows();
    const { result } = renderHook(
      () => ({
        list: useChartData(list, EXPERIMENT_ID, undefined),
        scalar: useChartData(scalar, EXPERIMENT_ID, undefined),
      }),
      { wrapper },
    );
    await waitFor(() => expect(result.current.list.rows).toHaveLength(3));
    await waitFor(() => expect(result.current.scalar.rows).toHaveLength(3));
    expect(spy.callCount).toBe(2);
    expect(
      spy.calls
        .map(readOf)
        .filter((read) => read.timedLists)
        .map((read) => read.timedLists),
    ).toEqual([{ columns: ["burst"], includeRows: false }]);
    expect(spy.calls.map(readOf).find((read) => !read.timedLists)?.columns).toBe("timestamp,f0");
  });

  it("keeps a joined chart out of an otherwise compatible shared read", async () => {
    const join = {
      tableName: "weather",
      matchColumn: "station",
      primaryTimeColumn: "timestamp",
      secondaryTimeColumn: "timestamp",
      toleranceMinutes: 5,
    };
    const joined = viz(
      "a",
      [
        ["x", "timestamp"],
        ["y", "f0"],
      ],
      { join },
    );
    const plain = viz("b", [
      ["x", "timestamp"],
      ["y", "f0"],
    ]);
    const spy = mountRows();
    const { result } = renderHook(
      () => ({
        joined: useChartData(joined, EXPERIMENT_ID, undefined),
        plain: useChartData(plain, EXPERIMENT_ID, undefined),
      }),
      { wrapper: dashboardWrapper([joined, plain]) },
    );
    await waitFor(() => expect(result.current.joined.rows).toHaveLength(3));
    await waitFor(() => expect(result.current.plain.rows).toHaveLength(3));
    expect(spy.calls).toHaveLength(2);
    expect(spy.calls.map((call) => readOf(call).join).filter(Boolean)).toEqual([join]);
  });

  it("reads Trace arrays separately while two scatter charts share a scalar read", async () => {
    const trace = {
      ...viz("trace", [
        ["values", "signal"],
        ["times", "sample_times"],
      ]),
      chartType: "trace" as const,
    };
    const byTime = {
      ...viz("time", [
        ["x", "timestamp"],
        ["y", "f0"],
      ]),
      chartType: "scatter" as const,
    };
    const byChannel = {
      ...viz("channel", [
        ["x", "channel"],
        ["y", "f0"],
      ]),
      chartType: "scatter" as const,
    };
    const reads = mountRows();

    const { result } = renderHook(
      () => ({
        trace: useChartData(trace, EXPERIMENT_ID, undefined),
        byTime: useChartData(byTime, EXPERIMENT_ID, undefined),
        byChannel: useChartData(byChannel, EXPERIMENT_ID, undefined),
      }),
      { wrapper: dashboardWrapper([trace, byTime, byChannel]) },
    );

    await waitFor(() => {
      expect(result.current.trace.rows).toHaveLength(3);
      expect(result.current.byTime.rows).toHaveLength(3);
      expect(result.current.byChannel.rows).toHaveLength(3);
    });
    expect(reads.calls.map((call) => readOf(call).columns).sort()).toEqual([
      "channel,f0,timestamp",
      "signal,sample_times",
    ]);
  });

  it("holds its read while its group waits to learn whether a line in it reads buckets", async () => {
    const line = viz("a", [
      ["x", "timestamp"],
      ["y", "f0"],
    ]);
    const scatter = {
      ...viz("b", [
        ["x", "channel"],
        ["y", "f0"],
      ]),
      chartType: "scatter" as const,
    };
    const reads = mountRows();

    const { result } = renderHook(() => useChartData(scatter, EXPERIMENT_ID, undefined), {
      wrapper: dashboardWrapper([line, scatter], { holdTableList: true }),
    });

    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(result.current.isLoading).toBe(true);
    expect(reads.called).toBe(false);
  });

  it("reads once for charts on one table and gives each its own order", async () => {
    const byTime = viz("a", [
      ["x", "timestamp"],
      ["y", "f0"],
    ]);
    const byChannel = viz("b", [
      ["x", "channel"],
      ["y", "f0"],
    ]);
    const spy = mountRows();

    const { result } = renderHook(
      () => ({
        byTime: useChartData(byTime, EXPERIMENT_ID, undefined, { orderBy: "timestamp" }),
        byChannel: useChartData(byChannel, EXPERIMENT_ID, undefined, { orderBy: "channel" }),
      }),
      { wrapper: dashboardWrapper([byTime, byChannel]) },
    );

    await waitFor(() => expect(result.current.byTime.rows).toHaveLength(3));
    await waitFor(() => expect(result.current.byChannel.rows).toHaveLength(3));

    expect(spy.callCount).toBe(1);
    expect(readOf(spy.calls[0])).toMatchObject({
      columns: "channel,f0,timestamp",
      orderBy: "timestamp",
      orderDirection: "ASC",
    });
    expect(result.current.byTime.rows.map((row) => row.channel)).toEqual(["b", "a", "c"]);
    expect(result.current.byChannel.rows.map((row) => row.channel)).toEqual(["a", "b", "c"]);
  });

  it("keeps the response order for a chart without an x column", async () => {
    const byTime = viz("a", [
      ["x", "timestamp"],
      ["y", "f0"],
    ]);
    const noX = viz("b", [["y", "channel"]]);
    mountRows();

    const { result } = renderHook(() => useChartData(noX, EXPERIMENT_ID, undefined), {
      wrapper: dashboardWrapper([byTime, noX]),
    });

    await waitFor(() => expect(result.current.rows).toHaveLength(3));
    expect(result.current.rows.map((row) => row.channel)).toEqual(["b", "a", "c"]);
  });

  it("falls back to its own read when the shared read fails", async () => {
    const a = viz("a", [
      ["x", "timestamp"],
      ["y", "f0"],
    ]);
    const b = viz("b", [
      ["x", "timestamp"],
      ["y", "channel"],
    ]);
    // A 4xx is not retried, so each read fails exactly once.
    const spy = server.mount(contract.experiments.queryExperimentData, { status: 404 });

    const { result } = renderHook(
      () => useChartData(a, EXPERIMENT_ID, undefined, { orderBy: "timestamp" }),
      { wrapper: dashboardWrapper([a, b]) },
    );

    await waitFor(() => expect(spy.callCount).toBe(2));
    expect(readOf(spy.calls[0]).columns).toBe("channel,f0,timestamp");
    expect(readOf(spy.calls[1]).columns).toBe("timestamp,f0");
    await waitFor(() => expect(result.current.error).toBeTruthy());
  });

  it("does not ask a failed group again when another of its charts mounts", async () => {
    const a = viz("a", [
      ["x", "timestamp"],
      ["y", "f0"],
    ]);
    const b = viz("b", [
      ["x", "timestamp"],
      ["y", "channel"],
    ]);
    const spy = server.mount(contract.experiments.queryExperimentData, { status: 404 });
    const wrapper = dashboardWrapper([a, b]);
    const isGroupRead = (call: (typeof spy.calls)[number]) =>
      readOf(call).columns === "channel,f0,timestamp";

    renderHook(() => useChartData(a, EXPERIMENT_ID, undefined, { orderBy: "timestamp" }), {
      wrapper,
    });
    await waitFor(() => expect(spy.callCount).toBe(2));

    renderHook(() => useChartData(b, EXPERIMENT_ID, undefined, { orderBy: "timestamp" }), {
      wrapper,
    });
    await waitFor(() => expect(spy.callCount).toBe(3));

    expect(spy.calls.filter(isGroupRead)).toHaveLength(1);
  });

  it("leaves an aggregated chart on its own request", async () => {
    const plain = viz("a", [
      ["x", "timestamp"],
      ["y", "f0"],
    ]);
    const aggregated = viz(
      "b",
      [
        ["x", "timestamp"],
        ["y", "f0"],
      ],
      { aggregation: { groupBy: [{ column: "timestamp", timeBucket: "hour" }] } },
    );
    const spy = mountRows();

    renderHook(() => useChartData(aggregated, EXPERIMENT_ID, undefined, { orderBy: "timestamp" }), {
      wrapper: dashboardWrapper([plain, aggregated]),
    });

    await waitFor(() => expect(spy.called).toBe(true));
    expect(spy.callCount).toBe(1);
    expect(JSON.stringify(readOf(spy.calls[0]).aggregation)).toContain("timestamp");
    expect(readOf(spy.calls[0]).columns).toBeUndefined();
  });
});
