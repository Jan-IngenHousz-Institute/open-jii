import {
  createExperimentDashboard,
  createExperimentTable,
  createExperimentDataTable,
  createFilterWidget,
  createVisualization,
  createVisualizationWidget,
  createTableWidget,
} from "@/test/factories";
import { stubIntersectionObserver } from "@/test/intersection-observer";
import type { SpyCall } from "@/test/msw/mount";
import { server } from "@/test/msw/server";
import { render, screen, waitFor } from "@/test/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";

import { contract } from "@repo/api/contract";
import {
  DISTINCT_VALUES_MAX_LIMIT,
  zExperimentDataReadBody,
} from "@repo/api/domains/experiment/data/experiment-data.schema";
import type {
  ExperimentRole,
  ExperimentVisualization,
} from "@repo/api/domains/experiment/visualizations/experiment-visualizations.schema";

import { DashboardRenderer } from "./dashboard-renderer";
import { useDashboardTableNames } from "./use-dashboard-table-names";

/** The read a request carried in its body. */
const readOf = (call: SpyCall | undefined) => zExperimentDataReadBody.parse(call?.body);

// The chart itself is Plotly; this test is about what the widgets request.
vi.mock("@/components/charts/cartesian-chart", () => ({
  CartesianChart: () => <div data-testid="chart" />,
}));
vi.mock("@/components/charts/plotly-preload", () => ({
  PlotlyPreload: () => null,
}));

const EXPERIMENT_ID = "exp-1";

function viz(id: string, sources: [ExperimentRole, string][]): ExperimentVisualization {
  return createVisualization({
    id,
    experimentId: EXPERIMENT_ID,
    chartType: "line",
    dataConfig: {
      tableName: "macro",
      dataSources: sources.map(([role, columnName]) => ({ tableName: "macro", columnName, role })),
    },
  });
}

const vizes = [
  viz("a", [
    ["x", "timestamp"],
    ["y", "f0"],
  ]),
  viz("b", [
    ["x", "timestamp"],
    ["y", "fm"],
  ]),
  viz("c", [
    ["x", "channel"],
    ["y", "signal"],
  ]),
];

function buildDashboard() {
  return createExperimentDashboard({
    experimentId: EXPERIMENT_ID,
    widgets: [
      createFilterWidget({
        config: {
          tableName: "macro",
          column: "device_id",
          operator: "equals",
          defaultValue: "dev-1",
        },
      }),
      ...vizes.map((item, index) =>
        createVisualizationWidget({
          layout: { col: 0, row: index * 4, colSpan: 6, rowSpan: 4 },
          config: { visualizationId: item.id, showTitle: true, showDescription: false },
        }),
      ),
    ],
  });
}

const COLUMNS = [
  { name: "timestamp", type_name: "TIMESTAMP", type_text: "TIMESTAMP" },
  { name: "f0", type_name: "DOUBLE", type_text: "DOUBLE" },
  { name: "fm", type_name: "DOUBLE", type_text: "DOUBLE" },
  { name: "channel", type_name: "STRING", type_text: "STRING" },
  { name: "signal", type_name: "DOUBLE", type_text: "DOUBLE" },
];

function mountEndpoints(filterEvaluatedAt?: string) {
  server.mount(contract.experiments.getExperimentTables, {
    body: [createExperimentTable({ identifier: "macro", totalRows: 1 })],
  });
  server.mount(contract.experiments.getExperimentTableColumns, { body: { columns: COLUMNS } });
  server.mount(contract.experiments.listExperimentVisualizations, { body: vizes });
  return server.mount(contract.experiments.queryExperimentData, {
    body: [
      createExperimentDataTable({
        filterEvaluatedAt,
        data: {
          columns: COLUMNS,
          rows: [{ timestamp: "2024-01-01T00:00:00Z", f0: 1, fm: 2, channel: "a", signal: 3 }],
          totalRows: 1,
          truncated: false,
        },
      }),
    ],
  });
}

describe("dashboard shared reads", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("shares one chart lookup with freshness and one data request across three charts", async () => {
    const dataSpy = mountEndpoints();
    const linked = server.mount(contract.experiments.listExperimentVisualizations, { body: vizes });
    const detail = server.mount(contract.experiments.getExperimentVisualization, {
      body: vizes[0],
    });

    const dashboard = buildDashboard();
    function DashboardWithFreshness() {
      const tables = useDashboardTableNames(EXPERIMENT_ID, dashboard.widgets);
      return (
        <>
          <output aria-label="Dashboard tables">{tables?.join(",")}</output>
          <DashboardRenderer dashboard={dashboard} experimentId={EXPERIMENT_ID} />
        </>
      );
    }
    render(<DashboardWithFreshness />);

    // The visualization widget is a dynamic import; give it room on a cold run.
    expect(await screen.findAllByTestId("chart", {}, { timeout: 10000 })).toHaveLength(3);
    expect(screen.getByLabelText("Dashboard tables")).toHaveTextContent("macro");
    expect(linked.callCount).toBe(1);
    expect(linked.calls[0]?.query.ids).toBe("a,b,c");
    expect(detail.called).toBe(false);
    // The filter widget makes its own page-size-1 read for column types; only
    // projected reads are chart reads.
    const chartReads = dataSpy.calls.filter((call) => readOf(call).columns !== undefined);
    expect(chartReads).toHaveLength(1);
    expect(readOf(chartReads[0])).toMatchObject({
      tableName: "macro",
      columns: "channel,f0,fm,signal,timestamp",
      orderBy: "timestamp",
      orderDirection: "ASC",
    });
    expect(readOf(chartReads[0]).filters).toEqual([
      { column: "device_id", operator: "equals", value: "dev-1" },
    ]);
  });

  it("keeps the same shared rows while the editor replaces a third chart link", async () => {
    const data = mountEndpoints();
    const dashboard = buildDashboard();
    const third = viz("c", [
      ["x", "timestamp"],
      ["y", "fm"],
    ]);
    const first = [vizes[0], vizes[1], third];
    server.mount(contract.experiments.listExperimentVisualizations, { body: first });
    const { rerender } = render(
      <DashboardRenderer dashboard={dashboard} experimentId={EXPERIMENT_ID} />,
    );
    await waitFor(() => expect(screen.getAllByTestId("chart")).toHaveLength(3), { timeout: 10000 });
    const [a, b] = screen.getAllByTestId("chart");
    const projections = () => data.calls.flatMap((call) => readOf(call).columns ?? []);
    expect(projections()).toEqual(["f0,fm,timestamp"]);

    const batch = Promise.withResolvers<void>();
    const list = server.mount(contract.experiments.listExperimentVisualizations, {
      body: [vizes[0], vizes[1], { ...third, id: "d" }],
      unblock: batch.promise,
    });
    const widgets = dashboard.widgets.map((widget) =>
      widget.type === "visualization" && widget.config.visualizationId === "c"
        ? { ...widget, config: { ...widget.config, visualizationId: "d" } }
        : widget,
    );
    rerender(
      <DashboardRenderer dashboard={{ ...dashboard, widgets }} experimentId={EXPERIMENT_ID} />,
    );
    await waitFor(() => expect(list.calls[0]?.query.ids).toBe("a,b,d"));
    expect(projections()).toEqual(["f0,fm,timestamp"]);
    const unchanged = screen.getAllByTestId("chart");
    expect(unchanged).toHaveLength(2);
    expect(unchanged[0]).toBe(a);
    expect(unchanged[1]).toBe(b);
    batch.resolve();
    await waitFor(() => expect(screen.getAllByTestId("chart")).toHaveLength(3));
    expect(projections()).toEqual(["f0,fm,timestamp"]);
  });

  it("shares relative chart reads while the table receives the same saved window", async () => {
    const dataSpy = mountEndpoints();
    const dashboard = buildDashboard();
    const filter = createFilterWidget({
      config: {
        tableName: "macro",
        column: "timestamp",
        operator: "between",
        defaultValue: { last: 24, unit: "hours" },
      },
    });
    dashboard.widgets = [
      filter,
      ...dashboard.widgets.filter((widget) => widget.type === "visualization"),
      createTableWidget({
        config: {
          tableName: "macro",
          pageSize: 10,
          columns: ["timestamp", "f0"],
          showTitle: true,
          showDescription: false,
        },
      }),
    ];
    render(<DashboardRenderer dashboard={dashboard} experimentId={EXPERIMENT_ID} />);
    expect(await screen.findAllByTestId("chart", {}, { timeout: 10000 })).toHaveLength(3);
    await screen.findByRole("table");
    const projected = dataSpy.calls.filter((call) => readOf(call).columns !== undefined);
    expect(projected.filter((call) => readOf(call).page === undefined)).toHaveLength(1);
    expect(projected.some((call) => readOf(call).page !== undefined)).toBe(true);
    for (const call of projected)
      expect(readOf(call).filters).toEqual([
        { column: "timestamp", operator: "between", value: { last: 24, unit: "hours" } },
      ]);
  });

  it("reuses the evaluated minute when nine more dashboard charts mount after the first answer", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-02T12:00:10.000Z"));
    const dataSpy = mountEndpoints("2026-11-02T12:00:00.000Z");
    const dashboard = buildDashboard();
    dashboard.widgets = [
      createFilterWidget({
        config: {
          tableName: "macro",
          column: "timestamp",
          operator: "between",
          defaultValue: { last: 24, unit: "hours" },
        },
      }),
      ...dashboard.widgets.filter((widget) => widget.type === "visualization"),
    ];
    const view = render(<DashboardRenderer dashboard={dashboard} experimentId={EXPERIMENT_ID} />);
    expect(await screen.findAllByTestId("chart", {}, { timeout: 10000 })).toHaveLength(3);
    await waitFor(() =>
      expect(screen.queryByText("dataFilters.rangePreview")).not.toBeInTheDocument(),
    );
    const more = Array.from({ length: 9 }, (_, i) =>
      createVisualizationWidget({
        config: { visualizationId: vizes[i % 3]?.id, showTitle: true, showDescription: false },
      }),
    );
    view.rerender(
      <DashboardRenderer
        dashboard={{ ...dashboard, widgets: [...dashboard.widgets, ...more] }}
        experimentId={EXPERIMENT_ID}
      />,
    );
    await waitFor(() => expect(screen.getAllByTestId("chart")).toHaveLength(12));
    expect(dataSpy.calls.filter((call) => readOf(call).columns !== undefined)).toHaveLength(1);
  });

  it("requests nothing while every widget is still below the fold", async () => {
    stubIntersectionObserver();
    const dataSpy = mountEndpoints();
    const listSpy = server.mount(contract.experiments.listExperimentVisualizations, {
      body: vizes,
    });

    const { container } = render(
      <DashboardRenderer dashboard={buildDashboard()} experimentId={EXPERIMENT_ID} />,
    );

    // The cards render; only their contents wait on the observer.
    await waitFor(() =>
      expect(container.querySelectorAll("[data-dashboard-widget]")).toHaveLength(
        buildDashboard().widgets.length,
      ),
    );

    expect(screen.queryByTestId("chart")).toBeNull();
    expect(listSpy.called).toBe(false);
    expect(dataSpy.called).toBe(false);
  });

  const answers: {
    state: string;
    answer: { delay?: "infinite"; status?: number; rows?: Record<string, unknown>[] };
    marker: { text?: string; testId?: string };
  }[] = [
    { state: "loading", answer: { delay: "infinite" }, marker: { text: "errors.loadingData" } },
    { state: "failed", answer: { status: 400 }, marker: { text: "errors.failedToLoadData" } },
    { state: "empty", answer: { rows: [] }, marker: { text: "errors.noData" } },
    {
      state: "drawing",
      answer: {
        rows: [{ timestamp: "2024-01-01T00:00:00Z", f0: 1, fm: 2, channel: "a", signal: 3 }],
      },
      marker: { testId: "chart" },
    },
  ];

  it.each(answers)(
    "names a dashboard filter its shared charts leave out while $state",
    async ({ answer, marker }) => {
      mountEndpoints();
      const rows = answer.rows ?? [];
      const reads = server.mount(contract.experiments.queryExperimentData, {
        delay: answer.delay,
        status: answer.status,
        body: answer.status
          ? { message: "Bad request" }
          : [
              createExperimentDataTable({
                data: { columns: [], rows, totalRows: rows.length, truncated: false },
              }),
            ],
      });
      const dashboard = buildDashboard();
      const tooLong = createFilterWidget({
        config: {
          tableName: "macro",
          column: "device_id",
          operator: "in",
          title: "Devices",
          defaultValue: Array.from(
            { length: DISTINCT_VALUES_MAX_LIMIT + 1 },
            (_, index) => `SN-${index}`,
          ),
        },
      });
      dashboard.widgets = [tooLong, ...dashboard.widgets];

      render(<DashboardRenderer dashboard={dashboard} experimentId={EXPERIMENT_ID} />);

      const marked = () =>
        marker.testId
          ? screen.getAllByTestId(marker.testId)
          : screen.getAllByText(marker.text ?? "");
      await waitFor(
        () => {
          expect(reads.calls.some((call) => readOf(call).columns !== undefined)).toBe(true);
          expect(marked()).toHaveLength(vizes.length);
        },
        { timeout: 10000 },
      );
      expect(screen.getAllByText("widget.filtersSkipped")).toHaveLength(vizes.length);
    },
  );
});
