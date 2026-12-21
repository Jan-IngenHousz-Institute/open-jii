import { experimentVisualizationIndexOptions } from "@/hooks/experiment/useExperimentVisualizationIndex/useExperimentVisualizationIndex";
import { orpc } from "@/lib/orpc";
import {
  createExperimentTable,
  createFilterWidget,
  createVisualization,
  createVisualizationWidget,
} from "@/test/factories";
import { server } from "@/test/msw/server";
import { AllProviders, act, createTestQueryClient } from "@/test/test-utils";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it } from "vitest";

import { contract } from "@repo/api/contract";
import type { ExperimentDashboardWidget } from "@repo/api/domains/experiment/dashboards/experiment-dashboards.schema";
import type { ExperimentTableMetadata } from "@repo/api/domains/experiment/data/experiment-data.schema";
import type {
  ExperimentChartDataConfig,
  ExperimentRole,
  ExperimentVisualization,
} from "@repo/api/domains/experiment/visualizations/experiment-visualizations.schema";

import { readColumnsOf } from "../experiment-visualizations/charts/data/data-sources";
import {
  DashboardFiltersProvider,
  useDashboardFilterWidget,
  useDashboardFiltersForTable,
} from "./dashboard-filters-context";
import {
  dashboardVisualizationIds,
  DashboardSharedReadsProvider,
  SHARED_READ_PENDING,
  useDashboardSharedRead,
} from "./dashboard-shared-reads-context";
import type { OwnRead } from "./dashboard-shared-reads-context";

const EXPERIMENT_ID = "exp-1";

function viz(
  id: string,
  tableName: string,
  sources: [ExperimentRole, string, string?][],
  rest: Partial<Pick<ExperimentChartDataConfig, "filters" | "aggregation">> = {},
): ExperimentVisualization {
  return createVisualization({
    id,
    experimentId: EXPERIMENT_ID,
    dataConfig: {
      tableName,
      dataSources: sources.map(([role, columnName, errorColumn]) => ({
        tableName,
        columnName,
        role,
        errorColumn,
      })),
      ...rest,
    },
  });
}

function widgetsFor(vizes: ExperimentVisualization[]): ExperimentDashboardWidget[] {
  return vizes.map((item) =>
    createVisualizationWidget({
      config: { visualizationId: item.id, showTitle: true, showDescription: false },
    }),
  );
}

// The hook's caller (useChartData) merges the dashboard filters into its own
// read the same way; mirror that here so the coverage check is exercised.
function useOwnSharedRead(item: ExperimentVisualization, extraColumns: string[] = []) {
  const dashboardFilters = useDashboardFiltersForTable(item.dataConfig.tableName);
  const filters =
    dashboardFilters.length > 0
      ? [...(item.dataConfig.filters ?? []), ...dashboardFilters]
      : item.dataConfig.filters;
  const own: OwnRead = {
    tableName: item.dataConfig.tableName,
    columns: [...readColumnsOf(item.dataConfig.dataSources), ...extraColumns],
    filters,
    aggregation: item.dataConfig.aggregation,
  };
  return useDashboardSharedRead(item.id, own);
}

// An empty table list counts every table as small, so no chart is drawn from buckets; null leaves
// the list unloaded.
function setup(
  index: ExperimentVisualization[] | undefined,
  widgets: ExperimentDashboardWidget[],
  tables: ExperimentTableMetadata[] | null = [],
) {
  const queryClient = createTestQueryClient();
  if (index) {
    queryClient.setQueryData(
      experimentVisualizationIndexOptions(EXPERIMENT_ID, dashboardVisualizationIds(widgets))
        .queryKey,
      index,
    );
  }
  if (tables) {
    queryClient.setQueryData(
      orpc.experiments.getExperimentTables.queryKey({ input: { id: EXPERIMENT_ID } }),
      { headers: { "x-data-source": "warehouse" }, body: tables },
    );
  }
  function Wrapper({ children }: { children: ReactNode }) {
    // A fresh array per render, as the editor form produces.
    const rendered = widgets.map((widget) => ({ ...widget }));
    return (
      <AllProviders queryClient={queryClient}>
        <DashboardFiltersProvider widgets={rendered}>
          <DashboardSharedReadsProvider experimentId={EXPERIMENT_ID} widgets={rendered}>
            {children}
          </DashboardSharedReadsProvider>
        </DashboardFiltersProvider>
      </AllProviders>
    );
  }
  return { queryClient, wrapper: Wrapper };
}

describe("DashboardSharedReadsProvider", () => {
  it("plans one read with the sorted column union and the shared x for charts on one table", () => {
    const a = viz("a", "macro", [
      ["x", "timestamp"],
      ["y", "f0"],
    ]);
    const b = viz("b", "macro", [
      ["x", "timestamp"],
      ["y", "fm", "fm_err"],
    ]);
    const { wrapper } = setup([a, b], widgetsFor([a, b]));

    const { result } = renderHook(() => ({ a: useOwnSharedRead(a), b: useOwnSharedRead(b) }), {
      wrapper,
    });

    expect(result.current.a).toEqual({
      tableName: "macro",
      columns: ["f0", "fm", "fm_err", "timestamp"],
      filters: undefined,
      orderBy: "timestamp",
    });
    expect(result.current.b).toBe(result.current.a);
  });

  it("replans the shared columns when a chart detail refreshes without a batch", async () => {
    const a = viz("a", "macro", [["y", "f0"]]);
    const b = viz("b", "macro", [["y", "fm"]]);
    const { queryClient, wrapper } = setup([a, b], widgetsFor([a, b]));
    const { result } = renderHook(() => useOwnSharedRead(a), { wrapper });
    expect(result.current).toMatchObject({ columns: ["f0", "fm"] });
    act(() => {
      queryClient.setQueryData(
        orpc.experiments.getExperimentVisualization.queryKey({
          input: { id: EXPERIMENT_ID, visualizationId: b.id },
        }),
        { ...viz("b", "macro", [["y", "signal"]]), updatedAt: "2025-01-01T00:00:00Z" },
      );
    });
    await waitFor(() => expect(result.current).toMatchObject({ columns: ["f0", "signal"] }));
  });

  it("keeps the last compatible read only for survivors until their replacement resolves", async () => {
    const a = viz("a", "macro", [["y", "f0"]]);
    const b = viz("b", "macro", [["y", "fm"]]);
    const d = viz("d", "macro", [["y", "fm"]]);
    const widgets = widgetsFor([a, b]);
    const { queryClient, wrapper } = setup([a, b], widgets);
    const { result, rerender } = renderHook(
      () => ({
        a: useOwnSharedRead(a),
        otherColumns: useOwnSharedRead(a, ["signal"]),
        otherTable: useOwnSharedRead(viz("a", "other", [["y", "f0"]])),
        b: useOwnSharedRead(b),
        d: useOwnSharedRead(d),
      }),
      { wrapper },
    );
    const original = result.current.a;
    expect(original).toMatchObject({ columns: ["f0", "fm"] });
    widgets.splice(1, 1, ...widgetsFor([d]));
    rerender();
    expect(result.current.a).toEqual(original);
    expect(result.current.b).toBeUndefined();
    expect(result.current.d).toBeUndefined();
    expect(result.current.otherColumns).toBeUndefined();
    expect(result.current.otherTable).toBeUndefined();
    act(() => {
      queryClient.setQueryData(
        experimentVisualizationIndexOptions(EXPERIMENT_ID, ["a", "d"]).queryKey,
        [a],
      );
    });
    await waitFor(() => expect(result.current.a).toBeUndefined());
  });

  it("replans pending links for current IDs and filters only within the same experiment", () => {
    const a = viz("a", "macro", [["y", "f0"]]);
    const b = viz("b", "macro", [["y", "fm"]]);
    const c = viz("c", "macro", [["y", "signal"]]);
    const widgets = widgetsFor([a, b, c]);
    const { queryClient } = setup([a, b, c], widgets);
    let experimentId = EXPERIMENT_ID;
    function Wrapper({ children }: { children: ReactNode }) {
      return (
        <AllProviders queryClient={queryClient}>
          <DashboardFiltersProvider widgets={widgets}>
            <DashboardSharedReadsProvider experimentId={experimentId} widgets={widgets}>
              {children}
            </DashboardSharedReadsProvider>
          </DashboardFiltersProvider>
        </AllProviders>
      );
    }

    const { result, rerender } = renderHook(() => useOwnSharedRead(a), { wrapper: Wrapper });
    expect(result.current).toMatchObject({ columns: ["f0", "fm", "signal"] });
    widgets.splice(
      2,
      1,
      createFilterWidget({
        config: {
          tableName: "macro",
          column: "device_id",
          operator: "equals",
          defaultValue: "dev-2",
        },
      }),
    );
    rerender();
    expect(result.current).toMatchObject({
      columns: ["f0", "fm"],
      filters: [{ column: "device_id", operator: "equals", value: "dev-2" }],
    });

    experimentId = "exp-2";
    rerender();
    expect(result.current).toBeUndefined();
  });

  it("leaves a line drawn from buckets out of its group's read", () => {
    const line = viz("line", "macro", [
      ["x", "timestamp"],
      ["y", "f0"],
    ]);
    const scatterA = {
      ...viz("a", "macro", [
        ["x", "ratio_initial"],
        ["y", "ratio_final"],
      ]),
      chartType: "scatter" as const,
    };
    const scatterB = {
      ...viz("b", "macro", [
        ["x", "ratio_initial"],
        ["y", "fm"],
      ]),
      chartType: "scatter" as const,
    };
    const { wrapper } = setup([line, scatterA, scatterB], widgetsFor([line, scatterA, scatterB]), [
      createExperimentTable({ identifier: "macro", totalRows: 77_000 }),
    ]);

    const { result } = renderHook(
      () => ({
        line: useOwnSharedRead(line),
        scatter: useOwnSharedRead(scatterA),
      }),
      { wrapper },
    );

    expect(result.current.line).toBeUndefined();
    expect(result.current.scatter).toEqual(
      expect.objectContaining({ columns: ["fm", "ratio_final", "ratio_initial"] }),
    );
  });

  it("holds a group while its table's size is unknown, since a line in it may leave", () => {
    const line = viz("line", "macro", [
      ["x", "timestamp"],
      ["y", "f0"],
    ]);
    const scatter = {
      ...viz("a", "macro", [
        ["x", "ratio_initial"],
        ["y", "ratio_final"],
      ]),
      chartType: "scatter" as const,
    };
    const { wrapper } = setup([line, scatter], widgetsFor([line, scatter]), null);

    const { result } = renderHook(() => useOwnSharedRead(scatter), { wrapper });

    expect(result.current).toBe(SHARED_READ_PENDING);
  });

  it("leaves a chart alone on its table without a plan", () => {
    const a = viz("a", "macro", [
      ["x", "timestamp"],
      ["y", "f0"],
    ]);
    const { wrapper } = setup([a], widgetsFor([a]));

    const { result } = renderHook(() => useOwnSharedRead(a), { wrapper });

    expect(result.current).toBeUndefined();
  });

  it("keeps aggregated charts out of groups", () => {
    const a = viz("a", "macro", [
      ["x", "timestamp"],
      ["y", "f0"],
    ]);
    const b = viz(
      "b",
      "macro",
      [
        ["x", "timestamp"],
        ["y", "fm"],
      ],
      { aggregation: { groupBy: [{ column: "timestamp", timeBucket: "hour" }] } },
    );
    const { wrapper } = setup([a, b], widgetsFor([a, b]));

    const { result } = renderHook(() => ({ a: useOwnSharedRead(a), b: useOwnSharedRead(b) }), {
      wrapper,
    });

    expect(result.current.a).toBeUndefined();
    expect(result.current.b).toBeUndefined();
  });

  it("groups by table and by the chart's own filters", () => {
    const a = viz("a", "macro", [
      ["x", "timestamp"],
      ["y", "f0"],
    ]);
    const otherTable = viz("b", "spectrum", [
      ["x", "timestamp"],
      ["y", "par"],
    ]);
    const otherFilters = viz(
      "c",
      "macro",
      [
        ["x", "timestamp"],
        ["y", "fm"],
      ],
      { filters: [{ column: "channel", operator: "equals", value: "1" }] },
    );
    const { wrapper } = setup(
      [a, otherTable, otherFilters],
      widgetsFor([a, otherTable, otherFilters]),
    );

    const { result } = renderHook(
      () => ({
        a: useOwnSharedRead(a),
        b: useOwnSharedRead(otherTable),
        c: useOwnSharedRead(otherFilters),
      }),
      { wrapper },
    );

    expect(result.current.a).toBeUndefined();
    expect(result.current.b).toBeUndefined();
    expect(result.current.c).toBeUndefined();
  });

  it("carries a not-in filter widget into both charts' plan and re-plans when it changes", () => {
    const a = viz("a", "macro", [
      ["x", "timestamp"],
      ["y", "f0"],
    ]);
    const b = viz("b", "macro", [
      ["x", "timestamp"],
      ["y", "fm"],
    ]);
    const filter = createFilterWidget({
      config: {
        tableName: "macro",
        column: "device_id",
        operator: "not_in",
        defaultValue: ["dev-1"],
      },
    });
    const { wrapper } = setup([a, b], [...widgetsFor([a, b]), filter]);

    const { result } = renderHook(
      () => ({
        a: useOwnSharedRead(a),
        b: useOwnSharedRead(b),
        widget: useDashboardFilterWidget(filter.id),
      }),
      { wrapper },
    );

    const before = result.current.a;
    expect(before).toEqual(
      expect.objectContaining({
        filters: [{ column: "device_id", operator: "not_in", value: ["dev-1"] }],
      }),
    );
    expect(result.current.b).toBe(before);

    act(() => {
      result.current.widget.setValue(["dev-2"]);
    });

    expect(result.current.a).not.toBe(before);
    expect(result.current.a).toEqual(
      expect.objectContaining({
        filters: [{ column: "device_id", operator: "not_in", value: ["dev-2"] }],
      }),
    );
  });

  it("orders the group by the x most members share and still covers the minority", () => {
    const a = viz("a", "macro", [
      ["x", "timestamp"],
      ["y", "f0"],
    ]);
    const b = viz("b", "macro", [
      ["x", "timestamp"],
      ["y", "fm"],
    ]);
    const c = viz("c", "macro", [
      ["x", "channel"],
      ["y", "signal"],
    ]);
    const { wrapper } = setup([a, b, c], widgetsFor([a, b, c]));

    const { result } = renderHook(() => ({ a: useOwnSharedRead(a), c: useOwnSharedRead(c) }), {
      wrapper,
    });

    expect(result.current.a).toEqual(expect.objectContaining({ orderBy: "timestamp" }));
    expect(result.current.c).toBe(result.current.a);
  });

  it("does not cover a read the plan does not carry", () => {
    const a = viz("a", "macro", [
      ["x", "timestamp"],
      ["y", "f0"],
    ]);
    const b = viz("b", "macro", [
      ["x", "timestamp"],
      ["y", "fm"],
    ]);
    const { wrapper } = setup([a, b], widgetsFor([a, b]));

    const { result } = renderHook(() => useOwnSharedRead(a, ["leaf_temp"]), { wrapper });

    expect(result.current).toBeUndefined();
  });

  it("returns nothing outside a dashboard", () => {
    const a = viz("a", "macro", [
      ["x", "timestamp"],
      ["y", "f0"],
    ]);
    const queryClient = createTestQueryClient();
    queryClient.setQueryData(experimentVisualizationIndexOptions(EXPERIMENT_ID).queryKey, [a]);

    const { result } = renderHook(() => useOwnSharedRead(a), {
      wrapper: ({ children }) => <AllProviders queryClient={queryClient}>{children}</AllProviders>,
    });

    expect(result.current).toBeUndefined();
  });

  it("never fetches the index on its own", async () => {
    const a = viz("a", "macro", [
      ["x", "timestamp"],
      ["y", "f0"],
    ]);
    const b = viz("b", "macro", [
      ["x", "timestamp"],
      ["y", "fm"],
    ]);
    const spy = server.mount(contract.experiments.listExperimentVisualizations, { body: [a, b] });
    const { wrapper } = setup(undefined, widgetsFor([a, b]));

    const { result } = renderHook(() => useOwnSharedRead(a), { wrapper });
    // Flush effects and microtasks: a subscribing provider would have started
    // its request by now if it were going to.
    await act(async () => Promise.resolve());

    expect(spy.called).toBe(false);
    expect(result.current).toBeUndefined();
  });

  it("keeps the plan's identity across renders that only rebuild the widgets array", () => {
    const a = viz("a", "macro", [
      ["x", "timestamp"],
      ["y", "f0"],
    ]);
    const b = viz("b", "macro", [
      ["x", "timestamp"],
      ["y", "fm"],
    ]);
    const { wrapper } = setup([a, b], widgetsFor([a, b]));

    const { result, rerender } = renderHook(() => useOwnSharedRead(a), { wrapper });
    const before = result.current;
    rerender();

    expect(before).toBeDefined();
    expect(result.current).toBe(before);
  });
});
