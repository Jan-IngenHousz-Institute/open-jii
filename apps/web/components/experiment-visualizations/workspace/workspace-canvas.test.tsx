import { createExperimentDataTable } from "@/test/factories";
import { server } from "@/test/msw/server";
import { act, createTestQueryClient, render, screen, waitFor } from "@/test/test-utils";
import { useForm } from "react-hook-form";
import { describe, expect, it, vi } from "vitest";

import { contract } from "@repo/api/contract";
import type { ExperimentDataFilter } from "@repo/api/domains/experiment/data/experiment-data.schema";
import {
  DISTINCT_VALUES_MAX_LIMIT,
  MAX_CHART_FILTERS,
  MAX_READ_FILTERS,
  zExperimentDataReadBody,
} from "@repo/api/domains/experiment/data/experiment-data.schema";
import type { CartesianSeries } from "@repo/ui/components/charts/cartesian-chart";

import { lineChartType } from "../charts/basic/line";
import type { ChartFormValues } from "../charts/chart-config";
import { WorkspaceCanvas } from "./workspace-canvas";

interface PreviewProps {
  data: CartesianSeries[];
  config: { xAxisType: string };
  uirevision: string;
  onRelayout: (event: Record<string, unknown>) => void;
}

let preview: PreviewProps;
vi.mock("@/components/charts/cartesian-chart", () => ({
  CartesianChart: (props: PreviewProps) => {
    preview = props;
    return <div data-testid="chart" />;
  },
}));

function defaults(overrides: Partial<ChartFormValues> = {}): ChartFormValues {
  return {
    name: "Untitled",
    description: "",
    chartFamily: lineChartType.family,
    chartType: lineChartType.type,
    config: lineChartType.defaultConfig(),
    dataConfig: lineChartType.defaultDataConfig(),
    ...overrides,
  };
}

function Harness({ formDefaults = defaults() }: { formDefaults?: ChartFormValues } = {}) {
  const form = useForm<ChartFormValues>({ defaultValues: formDefaults });
  return <WorkspaceCanvas control={form.control} experimentId="exp-1" visualizationId="viz-1" />;
}

describe("WorkspaceCanvas", () => {
  it("resets both zooms when adding and removing an ordinary Y with both reads cached", async () => {
    const points = Array.from({ length: 10_000 }, (_, i) => ({
      __openjii_reading_series: "burst",
      __openjii_reading_time: i + 1,
      __openjii_reading_value: i % 17,
    }));
    const mountRead = (rows: Record<string, unknown>[]) =>
      server.mount(contract.experiments.queryExperimentData, {
        body: [
          createExperimentDataTable({
            data: { columns: [], rows, totalRows: rows.length, truncated: false },
          }),
        ],
      });
    const timed = {
      role: "y",
      tableName: "readings",
      columnName: "burst",
      timedList: true,
    } as const;
    const scalar = { role: "y", tableName: "readings", columnName: "temp" } as const;
    let setScalar: (include: boolean) => void;
    function Editor() {
      const form = useForm<ChartFormValues>({
        defaultValues: defaults({
          config: { ...lineChartType.defaultConfig(), xAxisType: "log" },
          dataConfig: { tableName: "readings", dataSources: [timed] },
        }),
      });
      setScalar = (include) =>
        form.setValue("dataConfig.dataSources", include ? [timed, scalar] : [timed]);
      return (
        <WorkspaceCanvas control={form.control} experimentId="exp-1" visualizationId="viz-1" />
      );
    }

    const lists = mountRead(points);
    const queryClient = createTestQueryClient();
    queryClient.setDefaultOptions({ queries: { gcTime: Infinity, retry: false } });
    render(<Editor />, { queryClient });
    await screen.findByTestId("chart");
    const both = mountRead([...points, { __openjii_reading_series: "", temp: 3 }]);
    act(() => setScalar(true));
    await waitFor(() => expect(preview.data).toHaveLength(2));
    const indexRevision = preview.uirevision;
    expect(preview.config.xAxisType).toBe("linear");
    act(() => preview.onRelayout({ "xaxis.range": [1000, 2000] }));
    expect(preview.data[0].x).toHaveLength(1003);

    act(() => setScalar(false));
    expect(preview.config.xAxisType).toBe("log");
    expect(preview.uirevision).not.toBe(indexRevision);
    expect(preview.data[0].x[0]).toBe(1);
    expect(preview.data[0].x.at(-1)).toBe(10_000);
    act(() => preview.onRelayout({ "xaxis.range": [2, 3] }));
    expect(preview.data[0].x).toHaveLength(903);

    act(() => setScalar(true));
    expect(preview.uirevision).toBe(indexRevision);
    expect(preview.config.xAxisType).toBe("linear");
    expect(preview.data[0].x.at(-1)).toBe(10_000);
    expect(lists.callCount).toBe(1);
    expect(both.callCount).toBe(1);
  });

  it("reads each timed list once and includes its error column in the preview", async () => {
    const spy = server.mount(contract.experiments.queryExperimentData, {
      body: [
        createExperimentDataTable({
          data: {
            columns: [],
            rows: [
              {
                __openjii_reading_series: "burst",
                __openjii_reading_time: 1,
                __openjii_reading_value: 10,
              },
            ],
            totalRows: 45,
            truncated: true,
          },
        }),
      ],
    });
    render(
      <Harness
        formDefaults={defaults({
          dataConfig: {
            tableName: "readings",
            dataSources: [
              { tableName: "readings", columnName: "burst", role: "y", timedList: true },
              {
                tableName: "readings",
                columnName: "burst",
                role: "y",
                timedList: true,
                errorColumn: "spread",
              },
            ],
          },
        })}
      />,
    );
    await waitFor(() => expect(screen.getByTestId("chart")).toBeInTheDocument());
    const read = zExperimentDataReadBody.parse(spy.calls[0]?.body);
    expect(read.columns).toBe("burst,spread");
    expect(read.timedLists).toEqual({
      columns: ["burst"],
      includeRows: false,
    });
    expect(screen.getByText("charts.highestWindow")).toBeInTheDocument();
  });

  it("warns when the preview hits the limit before a timed series appears", async () => {
    server.mount(contract.experiments.queryExperimentData, {
      body: [
        createExperimentDataTable({
          data: {
            columns: [],
            rows: [{ __openjii_reading_series: "", temp: 7 }],
            totalRows: 3,
            truncated: true,
          },
        }),
      ],
    });
    render(
      <Harness
        formDefaults={defaults({
          dataConfig: {
            tableName: "readings",
            dataSources: [
              { tableName: "readings", columnName: "temp", role: "y" },
              { tableName: "readings", columnName: "burst", role: "y", timedList: true },
            ],
          },
        })}
      />,
    );
    expect(await screen.findByText(/charts.keptFirst.*charts.noReadings/)).toBeInTheDocument();
  });

  it("shows the no-table placeholder when no tableName is selected", () => {
    render(
      <Harness
        formDefaults={defaults({
          dataConfig: { tableName: "", dataSources: [] },
        })}
      />,
    );

    expect(screen.getByText("workspace.canvas.noTable")).toBeInTheDocument();
    expect(screen.getByText("workspace.canvas.selectTable")).toBeInTheDocument();
  });

  it("shows the no-columns placeholder when a table is picked but no columns are configured", () => {
    render(
      <Harness
        formDefaults={defaults({
          dataConfig: {
            tableName: "readings",
            dataSources: [
              { tableName: "readings", columnName: "", role: "x" },
              { tableName: "readings", columnName: "", role: "y" },
            ],
          },
        })}
      />,
    );

    expect(screen.getByText("workspace.canvas.noColumns")).toBeInTheDocument();
  });

  it("shows the loading state while data is in flight (table + columns set)", () => {
    server.mount(contract.experiments.queryExperimentData, {
      body: [
        createExperimentDataTable({
          data: { columns: [], rows: [], totalRows: 0, truncated: false },
        }),
      ],
      delay: 100,
    });

    render(
      <Harness
        formDefaults={defaults({
          dataConfig: {
            tableName: "readings",
            dataSources: [
              { tableName: "readings", columnName: "time", role: "x" },
              { tableName: "readings", columnName: "temp", role: "y" },
            ],
          },
        })}
      />,
    );

    expect(screen.getByText("workspace.canvas.loading")).toBeInTheDocument();
  });

  it("renders the chart-area container once data resolves", async () => {
    server.mount(contract.experiments.queryExperimentData, {
      body: [
        createExperimentDataTable({
          data: {
            columns: [
              { name: "time", type_name: "DOUBLE", type_text: "DOUBLE" },
              { name: "temp", type_name: "DOUBLE", type_text: "DOUBLE" },
            ],
            rows: [
              { time: 1, temp: 21 },
              { time: 2, temp: 22 },
            ],
            totalRows: 2,
            truncated: false,
          },
        }),
      ],
    });

    render(
      <Harness
        formDefaults={defaults({
          dataConfig: {
            tableName: "readings",
            dataSources: [
              { tableName: "readings", columnName: "time", role: "x" },
              { tableName: "readings", columnName: "temp", role: "y" },
            ],
          },
        })}
      />,
    );

    // Once loading clears, the loading text is gone — implies the renderer
    // chrome (Plotly container) is mounted.
    await waitFor(() =>
      expect(screen.queryByText("workspace.canvas.loading")).not.toBeInTheDocument(),
    );
    expect(screen.queryByText("charts.truncated")).not.toBeInTheDocument();
  });

  it("says the preview holds part of the data when its read was stopped short", async () => {
    server.mount(contract.experiments.queryExperimentData, {
      body: [
        createExperimentDataTable({
          data: {
            columns: [
              { name: "time", type_name: "DOUBLE", type_text: "DOUBLE" },
              { name: "temp", type_name: "DOUBLE", type_text: "DOUBLE" },
            ],
            rows: [
              { time: 1, temp: 21 },
              { time: 2, temp: 22 },
            ],
            totalRows: 553_000,
            truncated: true,
          },
        }),
      ],
    });

    render(
      <Harness
        formDefaults={defaults({
          dataConfig: {
            tableName: "readings",
            dataSources: [
              { tableName: "readings", columnName: "time", role: "x" },
              { tableName: "readings", columnName: "temp", role: "y" },
            ],
          },
        })}
      />,
    );

    expect(await screen.findByText("charts.truncated")).toBeInTheDocument();
  });
});

describe("WorkspaceCanvas filters past a read's limits", () => {
  const equalsFilters = (count: number): ExperimentDataFilter[] =>
    Array.from({ length: count }, (_, index) => ({
      column: `column_${index}`,
      operator: "equals",
      value: index,
    }));
  const longList: ExperimentDataFilter = {
    column: "device_id",
    operator: "in",
    value: Array.from({ length: DISTINCT_VALUES_MAX_LIMIT + 1 }, (_, index) => `SN-${index}`),
  };

  it.each([
    { saved: "51 filters", filters: equalsFilters(MAX_CHART_FILTERS + 1), sent: MAX_CHART_FILTERS },
    { saved: "101 filters", filters: equalsFilters(MAX_READ_FILTERS + 1), sent: MAX_CHART_FILTERS },
    { saved: "a 1,001-value list", filters: [longList, ...equalsFilters(1)], sent: 1 },
  ])(
    "previews $saved with the read a viewer sends, names what it leaves out, and keeps the draft",
    async ({ filters, sent }) => {
      const spy = server.mount(contract.experiments.queryExperimentData, {
        body: [
          createExperimentDataTable({
            data: { columns: [], rows: [{ time: 1, temp: 21 }], totalRows: 1, truncated: false },
          }),
        ],
      });
      let watched: ExperimentDataFilter[] | undefined;
      function FilterHarness() {
        const form = useForm<ChartFormValues>({
          defaultValues: defaults({
            dataConfig: {
              tableName: "readings",
              dataSources: [
                { tableName: "readings", columnName: "time", role: "x" },
                { tableName: "readings", columnName: "temp", role: "y" },
              ],
              filters,
            },
          }),
        });
        watched = form.watch("dataConfig.filters");
        return (
          <WorkspaceCanvas control={form.control} experimentId="exp-1" visualizationId="viz-1" />
        );
      }

      render(<FilterHarness />);

      expect(await screen.findByText("widget.filtersSkipped")).toBeInTheDocument();
      expect(spy.calls.length).toBeGreaterThan(0);
      for (const call of spy.calls) {
        const read = zExperimentDataReadBody.safeParse(call.body);
        expect(read.success).toBe(true);
        expect(read.data?.filters).toHaveLength(sent);
      }
      expect(watched).toEqual(filters);
    },
  );

  function renderWithLongList() {
    render(
      <Harness
        formDefaults={defaults({
          dataConfig: {
            tableName: "readings",
            dataSources: [
              { tableName: "readings", columnName: "time", role: "x" },
              { tableName: "readings", columnName: "temp", role: "y" },
            ],
            filters: [longList],
          },
        })}
      />,
    );
  }

  const answerRows = (rows: Record<string, unknown>[]) => [
    createExperimentDataTable({
      data: { columns: [], rows, totalRows: rows.length, truncated: false },
    }),
  ];
  const notice = () => screen.getByText("widget.filtersSkipped");

  it("names the filter it leaves out while loading", async () => {
    const held = server.mount(contract.experiments.queryExperimentData, { delay: "infinite" });

    renderWithLongList();

    await waitFor(() => expect(held.called).toBe(true));
    expect(screen.getByText("workspace.canvas.loading")).toBeInTheDocument();
    expect(notice()).toBeInTheDocument();
  });

  it("names the filter it leaves out once its read failed", async () => {
    server.mount(contract.experiments.queryExperimentData, { status: 400 });

    renderWithLongList();

    expect(await screen.findByText("errors.failedToLoadData")).toBeInTheDocument();
    expect(notice()).toBeInTheDocument();
  });

  it("names the filter it leaves out once its read came back empty", async () => {
    server.mount(contract.experiments.queryExperimentData, { body: answerRows([]) });

    renderWithLongList();

    expect(await screen.findByText("errors.noData")).toBeInTheDocument();
    expect(notice()).toBeInTheDocument();
  });

  it("names the filter it leaves out once it draws", async () => {
    server.mount(contract.experiments.queryExperimentData, {
      body: answerRows([{ time: 1, temp: 21 }]),
    });

    renderWithLongList();

    expect(await screen.findByTestId("chart")).toBeInTheDocument();
    expect(notice()).toBeInTheDocument();
  });
});

describe("ordered calculation preview validation", () => {
  it.each([false, true])(
    "holds an incomplete or grouped row window without issuing a request, grouped=%s",
    (grouped) => {
      const spy = server.mount(contract.experiments.queryExperimentData, {
        body: [createExperimentDataTable()],
      });
      render(
        <Harness
          formDefaults={defaults({
            dataConfig: {
              tableName: "readings",
              dataSources: [
                { tableName: "readings", columnName: "time", role: "x" },
                {
                  tableName: "readings",
                  columnName: "temp",
                  role: "y",
                  aggregate: "previous",
                  ...(grouped ? { orderColumn: "time" } : {}),
                },
              ],
              ...(grouped
                ? { aggregation: { groupBy: [{ column: "time", timeBucket: "hour" }] } }
                : {}),
            },
          })}
        />,
      );
      expect(screen.getByText("workspace.canvas.incompleteWindowTitle")).toBeInTheDocument();
      expect(spy.called).toBe(false);
    },
  );
});
