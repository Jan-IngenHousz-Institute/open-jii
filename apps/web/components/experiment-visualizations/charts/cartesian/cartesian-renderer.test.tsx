import {
  createExperimentDataTable,
  createExperimentTable,
  createVisualization,
} from "@/test/factories";
import { API_URL } from "@/test/msw/mount";
import type { SpyCall } from "@/test/msw/mount";
import { server } from "@/test/msw/server";
import { act, render, screen, userEvent, waitFor } from "@/test/test-utils";
import { delay, http } from "msw";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { contract } from "@repo/api/contract";
import type { ExperimentDataFilter } from "@repo/api/domains/experiment/data/experiment-data.schema";
import {
  DISTINCT_VALUES_MAX_LIMIT,
  zExperimentDataReadBody,
} from "@repo/api/domains/experiment/data/experiment-data.schema";
import { zExperimentChartDataConfig } from "@repo/api/domains/experiment/visualizations/experiment-visualizations.schema";
import type { CartesianSeries } from "@repo/ui/components/charts/cartesian-chart";
import type { PlotlyChartConfig } from "@repo/ui/components/charts/types";

import { BarRenderer } from "../basic/bar/renderer";
import { lineDefaultConfig } from "../basic/line/defaults";
import { ScatterRenderer } from "../basic/scatter/renderer";
import { sanitizeDataConfigForSave } from "../data/aggregation";
import { CartesianRenderer } from "./cartesian-renderer";

/** The read a request carried in its body. */
const readOf = (call: SpyCall | undefined) => zExperimentDataReadBody.parse(call?.body);

interface CartesianChartProps {
  uirevision?: string;
  config: PlotlyChartConfig;
  data: CartesianSeries[];
  onRelayout?: (event: Record<string, unknown>) => void;
}

const { cartesianChart } = vi.hoisted(() => ({
  cartesianChart: vi.fn((_props: CartesianChartProps) => null),
}));
vi.mock("@/components/charts/cartesian-chart", () => ({
  CartesianChart: cartesianChart,
}));

function renderedProps(): CartesianChartProps {
  const call = cartesianChart.mock.calls.at(-1);
  if (!call) {
    throw new Error("CartesianChart was never rendered");
  }
  return call[0];
}

function renderedConfig(): PlotlyChartConfig {
  return renderedProps().config;
}

function buildViz(overrides: Parameters<typeof createVisualization>[0] = {}) {
  return createVisualization({
    chartType: "line",
    chartFamily: "basic",
    config: { ...lineDefaultConfig() },
    dataConfig: {
      tableName: "readings",
      dataSources: [
        { tableName: "readings", columnName: "time", role: "x" },
        { tableName: "readings", columnName: "load", role: "y" },
      ],
    },
    ...overrides,
  });
}

describe("CartesianRenderer", () => {
  beforeEach(() => {
    cartesianChart.mockClear();
  });

  it.each([2, 5002])("updates group markers on a scatter with %i points", (pointCount) => {
    const viz = buildViz({
      chartType: "scatter",
      config: { colorMode: "categorical", marker: { symbol: "star" } },
    });
    viz.dataConfig.dataSources.push({ tableName: "readings", columnName: "site", role: "color" });
    const rows = Array.from({ length: pointCount }, (_, time) => ({
      time,
      load: time % 97,
      site: time % 2 === 0 ? "A" : "B",
    }));
    const legend = () =>
      renderedProps()
        .data.filter((series) => series.showlegend !== false)
        .map((series) => [series.name, series.marker?.symbol]);
    const { rerender } = render(
      <ScatterRenderer visualization={viz} experimentId="exp-1" data={rows} />,
    );

    expect(legend()).toEqual([
      ["A", "star"],
      ["B", "star"],
    ]);
    expect(renderedConfig().useWebGL).toBe(pointCount > 5000);

    const grouped = { ...viz, config: { ...viz.config, markerShapePerGroup: true } };
    rerender(<ScatterRenderer visualization={grouped} experimentId="exp-1" data={rows} />);
    expect(legend()).toEqual([
      ["A", "circle"],
      ["B", "square"],
    ]);

    rerender(<ScatterRenderer visualization={viz} experimentId="exp-1" data={rows} />);
    expect(legend()).toEqual([
      ["A", "star"],
      ["B", "star"],
    ]);
  });

  it("reads a saved hourly distinct sensor count and renders its aggregate alias as numeric bars", async () => {
    const dataConfig = sanitizeDataConfigForSave({
      tableName: "readings",
      dataSources: [
        { tableName: "readings", columnName: "time", role: "x" },
        { tableName: "readings", columnName: "sensor_id", role: "y", aggregate: "count_distinct" },
      ],
      aggregation: { groupBy: [{ column: "time", timeBucket: "hour" }] },
    });
    expect(dataConfig.aggregation?.functions).toEqual([
      { column: "sensor_id", function: "count_distinct", alias: "sensor_id_count_distinct_s1" },
    ]);
    server.mount(contract.experiments.getExperimentTables, {
      body: [createExperimentTable({ identifier: "readings", totalRows: 6 })],
    });
    server.mount(contract.experiments.getExperimentTableColumns, {
      body: {
        columns: [
          { name: "time", type_name: "TIMESTAMP", type_text: "TIMESTAMP" },
          { name: "sensor_id", type_name: "STRING", type_text: "STRING" },
        ],
      },
    });
    const reads = server.mount(contract.experiments.queryExperimentData, {
      body: [
        createExperimentDataTable({
          data: {
            columns: [],
            rows: [
              { time_hour: "2026-06-01T08:00:00.000Z", sensor_id_count_distinct_s1: "2" },
              { time_hour: "2026-06-01T09:00:00.000Z", sensor_id_count_distinct_s1: "1" },
            ],
            totalRows: 2,
            truncated: false,
          },
        }),
      ],
    });
    render(
      <BarRenderer
        experimentId="exp-1"
        visualization={buildViz({
          chartType: "bar",
          config: { xAxisType: "date", yAxisType: "linear" },
          dataConfig: zExperimentChartDataConfig.parse(JSON.parse(JSON.stringify(dataConfig))),
        })}
      />,
    );
    await waitFor(() => expect(renderedProps().data[0]?.y).toEqual([2, 1]));
    expect(renderedProps().data[0].x).toEqual([
      "2026-06-01T08:00:00.000Z",
      "2026-06-01T09:00:00.000Z",
    ]);
    expect(renderedConfig().yAxisType).toBe("linear");
    expect(reads.calls.length).toBeGreaterThan(0);
    expect(reads.calls[0].body).toEqual(
      expect.objectContaining({ aggregation: dataConfig.aggregation }),
    );
  });

  // The stored config carries `useWebGL: false` from the chart-type defaults,
  // and no UI can change it, so the point count is what has to decide.
  describe("WebGL escalation", () => {
    const rowsOf = (count: number) =>
      Array.from({ length: count }, (_, i) => ({ time: i, load: i % 97 }));

    it("escalates a chart drawing more markers than SVG handles to WebGL", () => {
      render(
        <CartesianRenderer
          visualization={buildViz({ chartType: "scatter" })}
          experimentId="exp-1"
          data={rowsOf(5001)}
          defaultTraceType="scatter"
        />,
      );
      expect(renderedConfig().useWebGL).toBe(true);
    });

    it("keeps a long line on SVG, where it is one path however long", () => {
      render(
        <CartesianRenderer
          visualization={buildViz()}
          experimentId="exp-1"
          data={rowsOf(40_000)}
          defaultTraceType="line"
        />,
      );
      expect(renderedConfig().useWebGL).toBe(false);
    });

    it("escalates a long line with error bars, which SVG draws one by one", () => {
      const viz = buildViz({
        dataConfig: {
          tableName: "readings",
          dataSources: [
            { tableName: "readings", columnName: "time", role: "x" },
            { tableName: "readings", columnName: "load", role: "y", errorColumn: "spread" },
          ],
        },
      });
      const rows = Array.from({ length: 40_000 }, (_, i) => ({
        time: i,
        load: Math.sin(i),
        spread: 1,
      }));
      render(
        <CartesianRenderer
          visualization={viz}
          experimentId="exp-1"
          data={rows}
          defaultTraceType="line"
        />,
      );
      expect(renderedConfig().useWebGL).toBe(true);
    });

    it("leaves a small chart on SVG", () => {
      render(
        <CartesianRenderer
          visualization={buildViz()}
          experimentId="exp-1"
          data={rowsOf(200)}
          defaultTraceType="line"
        />,
      );
      expect(renderedConfig().useWebGL).toBe(false);
    });

    it("honours a config that explicitly opts in", () => {
      const viz = buildViz({ config: { ...lineDefaultConfig(), useWebGL: true } });
      render(
        <CartesianRenderer
          visualization={viz}
          experimentId="exp-1"
          data={rowsOf(10)}
          defaultTraceType="line"
        />,
      );
      expect(renderedConfig().useWebGL).toBe(true);
    });
  });

  describe("screen resolution", () => {
    const rows = Array.from({ length: 40_000 }, (_, i) => ({ time: i, load: Math.sin(i / 30) }));

    function renderLongLine() {
      render(
        <CartesianRenderer
          visualization={buildViz()}
          experimentId="exp-1"
          data={rows}
          defaultTraceType="line"
        />,
      );
    }

    it("draws a long line at screen resolution and says so", () => {
      renderLongLine();

      expect(renderedProps().data[0].x.length).toBeLessThan(10_000);
      expect(screen.getByText("charts.reduced")).toBeInTheDocument();
    });

    it("draws every point on request, and back", async () => {
      renderLongLine();

      await userEvent.click(screen.getByRole("button", { name: "charts.showAllPoints" }));
      expect(renderedProps().data[0].x).toHaveLength(40_000);
      expect(screen.getByText("charts.showingAllPoints")).toBeInTheDocument();

      await userEvent.click(screen.getByRole("button", { name: "charts.drawAtResolution" }));
      expect(renderedProps().data[0].x.length).toBeLessThan(10_000);
    });

    it("hides the markers of a densely marked line and offers them back", async () => {
      const viz = buildViz({ config: { ...lineDefaultConfig(), mode: "lines+markers" } });
      render(
        <CartesianRenderer
          visualization={viz}
          experimentId="exp-1"
          data={rows.slice(0, 2_500)}
          defaultTraceType="line"
        />,
      );
      expect(renderedProps().data[0].mode).toBe("lines");
      expect(screen.getByText("charts.reduced")).toBeInTheDocument();

      await userEvent.click(screen.getByRole("button", { name: "charts.showAllPoints" }));
      expect(renderedProps().data[0].mode).toBe("lines+markers");
    });

    it.each([
      { from: "log", to: "linear", zoom: [2, 3], drawn: 903 },
      { from: "linear", to: "log", zoom: [100, 1000], drawn: 903 },
    ] as const)(
      "drops an ordinary line's zoom only when its scale goes from $from to $to",
      ({ from, to, zoom, drawn }) => {
        const chart = (xAxisType: "log" | "linear", xAxisTitle?: string) => (
          <CartesianRenderer
            visualization={buildViz({ id: "ordinary", config: { xAxisType, xAxisTitle } })}
            experimentId="exp-1"
            data={rows.slice(1)}
            defaultTraceType="line"
          />
        );
        const { rerender } = render(chart(from));
        const whole = renderedProps().data[0].x;
        act(() => renderedProps().onRelayout?.({ "xaxis.range": zoom }));
        const zoomed = renderedProps();
        expect(zoomed.data[0].x).toHaveLength(drawn);
        expect(zoomed.data[0].x[0]).toBe(99);

        rerender(chart(from, "Time"));
        expect(renderedProps().uirevision).toBe(zoomed.uirevision);
        expect(renderedProps().data[0].x).toEqual(zoomed.data[0].x);

        rerender(chart(to, "Time"));
        expect(renderedProps().uirevision).not.toBe(zoomed.uirevision);
        expect(renderedProps().data[0].x).toEqual(whole);
      },
    );

    it("redraws the zoomed range at full detail", () => {
      renderLongLine();

      act(() => renderedProps().onRelayout?.({ "xaxis.range[0]": 1_000, "xaxis.range[1]": 1_100 }));

      const zoomed = renderedProps().data[0].x;
      expect(zoomed[0]).toBe(999);
      expect(zoomed).toHaveLength(103);
    });
  });

  it("shows the empty-state when there are no rows", () => {
    render(
      <CartesianRenderer
        visualization={buildViz()}
        experimentId="exp-1"
        data={[]}
        defaultTraceType="line"
      />,
    );
    expect(screen.getByText("errors.noData")).toBeInTheDocument();
  });

  it("names a configured column the table no longer holds, rather than a failed read", async () => {
    server.mount(contract.experiments.getExperimentTables, {
      body: [createExperimentTable({ identifier: "readings", totalRows: 6 })],
    });
    server.mount(contract.experiments.getExperimentTableColumns, {
      body: { columns: [{ name: "time", type_name: "TIMESTAMP", type_text: "TIMESTAMP" }] },
    });
    server.mount(contract.experiments.queryExperimentData, { status: 400 });

    render(
      <CartesianRenderer visualization={buildViz()} experimentId="exp-1" defaultTraceType="line" />,
    );

    expect(await screen.findByText("errors.missingColumn:load")).toBeInTheDocument();
    expect(screen.getByText("errors.configuration")).toBeInTheDocument();
    expect(screen.queryByText("errors.failedToLoadData")).not.toBeInTheDocument();
  });

  it("draws a chart whose read succeeds, though the column list lacks one of its columns", async () => {
    server.mount(contract.experiments.getExperimentTables, {
      body: [createExperimentTable({ identifier: "readings", totalRows: 6 })],
    });
    server.mount(contract.experiments.getExperimentTableColumns, {
      body: { columns: [{ name: "time", type_name: "TIMESTAMP", type_text: "TIMESTAMP" }] },
    });
    server.mount(contract.experiments.queryExperimentData, {
      body: [
        createExperimentDataTable({
          data: {
            columns: [],
            rows: [{ time: "2026-09-25T00:00:00.000Z", load: "5" }],
            totalRows: 1,
            truncated: false,
          },
        }),
      ],
    });

    render(
      <CartesianRenderer visualization={buildViz()} experimentId="exp-1" defaultTraceType="line" />,
    );

    await waitFor(() => expect(renderedProps().data[0]?.y).toEqual([5]));
    expect(screen.queryByText("errors.missingColumn:load")).not.toBeInTheDocument();
  });

  it("renders the chart frame with rows + both axes configured", () => {
    const rows = [
      { time: 1, load: 10 },
      { time: 2, load: 20 },
    ];
    const { container } = render(
      <CartesianRenderer
        visualization={buildViz()}
        experimentId="exp-1"
        data={rows}
        defaultTraceType="line"
      />,
    );
    expect(screen.queryByText("errors.noData")).not.toBeInTheDocument();
    expect(container.querySelector(".flex.h-full.w-full.flex-col")).toBeInTheDocument();
  });

  it("renders when only Y is configured (X synthesised from row indices)", () => {
    const viz = buildViz({
      dataConfig: {
        tableName: "readings",
        dataSources: [
          { tableName: "readings", columnName: "", role: "x" },
          { tableName: "readings", columnName: "load", role: "y" },
        ],
      },
    });
    const rows = [{ load: 10 }, { load: 20 }];
    render(
      <CartesianRenderer
        visualization={viz}
        experimentId="exp-1"
        data={rows}
        defaultTraceType="line"
      />,
    );
    expect(screen.queryByText("errors.noData")).not.toBeInTheDocument();
  });

  it("renders multiple Y series without throwing", () => {
    const viz = buildViz({
      dataConfig: {
        tableName: "readings",
        dataSources: [
          { tableName: "readings", columnName: "time", role: "x" },
          { tableName: "readings", columnName: "load", role: "y" },
          { tableName: "readings", columnName: "saturation", role: "y" },
        ],
      },
    });
    const rows = [
      { time: 1, load: 10, saturation: 30 },
      { time: 2, load: 20, saturation: 40 },
    ];
    render(
      <CartesianRenderer
        visualization={viz}
        experimentId="exp-1"
        data={rows}
        defaultTraceType="line"
      />,
    );
    expect(screen.queryByText("errors.noData")).not.toBeInTheDocument();
  });

  it("renders with a categorical color mapping", () => {
    const viz = buildViz({
      config: { ...lineDefaultConfig(), colorMode: "categorical" },
      dataConfig: {
        tableName: "readings",
        dataSources: [
          { tableName: "readings", columnName: "time", role: "x" },
          { tableName: "readings", columnName: "load", role: "y" },
          { tableName: "readings", columnName: "lab", role: "color" },
        ],
      },
    });
    const rows = [
      { time: 1, load: 10, lab: "A" },
      { time: 2, load: 20, lab: "B" },
    ];
    render(
      <CartesianRenderer
        visualization={viz}
        experimentId="exp-1"
        data={rows}
        defaultTraceType="line"
      />,
    );
    expect(screen.queryByText("errors.noData")).not.toBeInTheDocument();
  });

  it("forwards the supportsContinuousColor flag without throwing", () => {
    const rows = [
      { time: 1, load: 10 },
      { time: 2, load: 20 },
    ];
    render(
      <CartesianRenderer
        visualization={buildViz()}
        experimentId="exp-1"
        data={rows}
        defaultTraceType="scatter"
        supportsContinuousColor
        supportsSize
      />,
    );
    expect(screen.queryByText("errors.noData")).not.toBeInTheDocument();
  });

  // A chart saved through the API has no colorMode. The renderer reads the
  // colour column's type from the table's column metadata to choose.
  describe("reads of a long series", () => {
    const answer = (call: SpyCall) => {
      const aggregation = JSON.stringify(readOf(call).aggregation ?? {});
      const rows = aggregation.includes("widthBucket")
        ? [
            {
              x_from: "2026-09-25T00:00:00.000Z",
              x_to: "2026-09-25T00:30:00.000Z",
              y0_low: "1",
              y0_high: "9",
              rows: "40000",
            },
            {
              x_from: "2026-09-25T01:00:00.000Z",
              x_to: "2026-09-25T01:30:00.000Z",
              y0_low: "2",
              y0_high: "8",
              rows: "40000",
            },
          ]
        : aggregation
          ? [{ x_from: "2026-09-25T00:00:00.000Z", x_to: "2026-09-26T00:00:00.000Z" }]
          : [{ time: "2026-09-25T00:00:00.000Z", load: "5" }];
      return [
        createExperimentDataTable({
          data: { columns: [], rows, totalRows: rows.length, truncated: false },
        }),
      ];
    };

    function mountTable(totalRows: number) {
      server.mount(contract.experiments.getExperimentTables, {
        body: [createExperimentTable({ identifier: "readings", totalRows })],
      });
      server.mount(contract.experiments.getExperimentTableColumns, {
        body: {
          columns: [
            { name: "time", type_name: "TIMESTAMP", type_text: "TIMESTAMP" },
            { name: "load", type_name: "DOUBLE", type_text: "DOUBLE" },
          ],
        },
      });
      return server.mount(contract.experiments.queryExperimentData, { body: answer });
    }

    it("draws a line over a large table from buckets without reading its rows", async () => {
      const reads = mountTable(80_000);

      render(
        <CartesianRenderer
          visualization={buildViz()}
          experimentId="exp-1"
          defaultTraceType="line"
        />,
      );

      await waitFor(() => expect(renderedProps().data[0]?.x).toHaveLength(4));
      expect(reads.calls.every((call) => readOf(call).aggregation !== undefined)).toBe(true);
    });

    it("marks the one row of a large table a line chart's filters match", async () => {
      mountTable(80_000);
      const at = "2026-09-25T00:00:00.000Z";
      server.mount(contract.experiments.queryExperimentData, {
        body: (call: SpyCall) => {
          const aggregation = JSON.stringify(readOf(call).aggregation ?? "");
          const rows = aggregation.includes("widthBucket")
            ? [{ x_from: at, x_to: at, y0_low: "5", y0_high: "5", rows: "1" }]
            : aggregation.includes("x_from")
              ? [{ x_from: at, x_to: at }]
              : [{ time: at, load: "5" }];
          return [
            createExperimentDataTable({
              data: { columns: [], rows, totalRows: rows.length, truncated: false },
            }),
          ];
        },
      });

      render(
        <CartesianRenderer
          visualization={buildViz()}
          experimentId="exp-1"
          defaultTraceType="line"
        />,
      );

      await waitFor(() => expect(renderedProps().data[0]?.y).toEqual([5]));
      expect(renderedProps().data[0]?.mode).toContain("markers");
    });

    it("shows the empty state when no row of a large table matches", async () => {
      mountTable(80_000);
      server.mount(contract.experiments.queryExperimentData, {
        body: [
          createExperimentDataTable({
            data: {
              columns: [],
              rows: [{ x_from: null, x_to: null }],
              totalRows: 1,
              truncated: false,
            },
          }),
        ],
      });

      render(
        <CartesianRenderer
          visualization={buildViz()}
          experimentId="exp-1"
          defaultTraceType="line"
        />,
      );

      expect(await screen.findByText("errors.noData")).toBeInTheDocument();
    });

    it("shows the empty state, not an earlier drawing, once new filters match no row", async () => {
      mountTable(80_000);
      const matchesNothing: ExperimentDataFilter = {
        column: "load",
        operator: "equals",
        value: "none",
      };
      server.mount(contract.experiments.queryExperimentData, {
        body: (call: SpyCall) =>
          readOf(call).filters?.some((filter) => filter.value === "none")
            ? [
                createExperimentDataTable({
                  data: {
                    columns: [],
                    rows: [{ x_from: null, x_to: null }],
                    totalRows: 1,
                    truncated: false,
                  },
                }),
              ]
            : answer(call),
      });
      const { rerender } = render(
        <CartesianRenderer
          visualization={buildViz()}
          experimentId="exp-1"
          defaultTraceType="line"
        />,
      );
      await waitFor(() => expect(renderedProps().data[0]?.x).toHaveLength(4));
      await userEvent.click(screen.getByRole("button", { name: "charts.showAllPoints" }));
      await waitFor(() => expect(renderedProps().data[0]?.x).toHaveLength(1));
      await userEvent.click(screen.getByRole("button", { name: "charts.drawAtResolution" }));
      await waitFor(() => expect(renderedProps().data[0]?.x).toHaveLength(4));

      const filtered = buildViz({
        dataConfig: {
          tableName: "readings",
          dataSources: [
            { tableName: "readings", columnName: "time", role: "x" },
            { tableName: "readings", columnName: "load", role: "y" },
          ],
          filters: [matchesNothing],
        },
      });
      rerender(
        <CartesianRenderer visualization={filtered} experimentId="exp-1" defaultTraceType="line" />,
      );

      expect(await screen.findByText("errors.noData")).toBeInTheDocument();
    });

    it("says part of a screen-resolution drawing is missing, without counting rows", async () => {
      mountTable(80_000);
      const isBucketRead = (call: SpyCall) =>
        JSON.stringify(readOf(call).aggregation ?? {}).includes("widthBucket");
      server.mount(contract.experiments.queryExperimentData, {
        body: (call: SpyCall) =>
          answer(call).map((table) =>
            isBucketRead(call) && table.data
              ? { ...table, data: { ...table.data, totalRows: 3, truncated: true } }
              : table,
          ),
      });

      render(
        <CartesianRenderer
          visualization={buildViz()}
          experimentId="exp-1"
          defaultTraceType="line"
        />,
      );

      expect(await screen.findByText("charts.partialResolution")).toBeInTheDocument();
      expect(screen.queryByText("charts.truncated")).not.toBeInTheDocument();
      expect(renderedProps().data[0]?.x).toHaveLength(4);
    });

    it("reads a small table's rows whole", async () => {
      const reads = mountTable(500);

      render(
        <CartesianRenderer
          visualization={buildViz()}
          experimentId="exp-1"
          defaultTraceType="line"
        />,
      );

      await waitFor(() => expect(renderedProps().data[0]?.x).toHaveLength(1));
      expect(reads.calls.some((call) => readOf(call).aggregation !== undefined)).toBe(false);
    });

    const tooLong: ExperimentDataFilter = {
      column: "device_id",
      operator: "in",
      value: Array.from({ length: DISTINCT_VALUES_MAX_LIMIT + 1 }, (_, index) => `SN-${index}`),
    };
    const isBucketRead = (body: unknown) => JSON.stringify(body).includes("widthBucket");
    const isRowRead = (call: SpyCall) => readOf(call).aggregation === undefined;
    // Bucket reads and row reads come back empty; the extent read still answers its range.
    const emptyAnswer = (call: SpyCall) => {
      const aggregation = JSON.stringify(readOf(call).aggregation ?? "");
      const isExtent = aggregation.includes("x_from") && !isBucketRead(call.body);
      return isExtent
        ? answer(call)
        : [
            createExperimentDataTable({
              data: { columns: [], rows: [], totalRows: 0, truncated: false },
            }),
          ];
    };

    function renderWithTooLong() {
      const viz = buildViz({
        dataConfig: {
          tableName: "readings",
          dataSources: [
            { tableName: "readings", columnName: "time", role: "x" },
            { tableName: "readings", columnName: "load", role: "y" },
          ],
          filters: [tooLong],
        },
      });
      render(
        <CartesianRenderer visualization={viz} experimentId="exp-1" defaultTraceType="line" />,
      );
    }

    /** Holds every bucket read; any other read falls through to the next handler. */
    function holdBucketReads() {
      const held: unknown[] = [];
      server.use(
        http.post(`${API_URL}/api/v1/experiments/:id/data/query`, async ({ request }) => {
          const body: unknown = await request.clone().json();
          if (isBucketRead(body)) {
            held.push(body);
            await delay("infinite");
          }
        }),
      );
      return held;
    }

    const notice = () => screen.getByText("widget.filtersSkipped");

    it("names a filter of its own its whole read leaves out while loading", async () => {
      mountTable(500);
      const held = server.mount(contract.experiments.queryExperimentData, { delay: "infinite" });

      renderWithTooLong();

      await waitFor(() => expect(held.calls.some(isRowRead)).toBe(true));
      expect(screen.getByText("errors.loadingData")).toBeInTheDocument();
      expect(notice()).toBeInTheDocument();
    });

    it("names a filter of its own its whole read leaves out once it failed", async () => {
      mountTable(500);
      server.mount(contract.experiments.queryExperimentData, { status: 400 });

      renderWithTooLong();

      expect(await screen.findByText("errors.failedToLoadData")).toBeInTheDocument();
      expect(notice()).toBeInTheDocument();
    });

    it("names a filter of its own its whole read leaves out once it came back empty", async () => {
      mountTable(500);
      server.mount(contract.experiments.queryExperimentData, { body: emptyAnswer });

      renderWithTooLong();

      expect(await screen.findByText("errors.noData")).toBeInTheDocument();
      expect(notice()).toBeInTheDocument();
    });

    it("names a filter of its own its whole read leaves out once it draws", async () => {
      mountTable(500);

      renderWithTooLong();

      await waitFor(() => expect(renderedProps().data[0]?.x).toHaveLength(1));
      expect(notice()).toBeInTheDocument();
    });

    it("names a filter of its own its zoomed read leaves out while the first buckets load", async () => {
      mountTable(80_000);
      const held = holdBucketReads();

      renderWithTooLong();

      await waitFor(() => expect(held).toHaveLength(1));
      expect(screen.getByText("errors.loadingData")).toBeInTheDocument();
      expect(notice()).toBeInTheDocument();
    });

    it("names a filter of its own its zoomed read leaves out once a window's buckets failed", async () => {
      mountTable(80_000);
      renderWithTooLong();
      await waitFor(() => expect(renderedProps().data[0]?.x).toHaveLength(4));

      const failed = server.mount(contract.experiments.queryExperimentData, { status: 400 });
      act(() =>
        renderedProps().onRelayout?.({
          "xaxis.range[0]": "2026-09-25T06:00:00.000Z",
          "xaxis.range[1]": "2026-09-25T18:00:00.000Z",
        }),
      );

      expect(await screen.findByText("errors.failedToLoadData")).toBeInTheDocument();
      expect(failed.calls.some((call) => isBucketRead(call.body))).toBe(true);
      expect(notice()).toBeInTheDocument();
    });

    it("names a filter of its own its zoomed read leaves out once its buckets came back empty", async () => {
      mountTable(80_000);
      const reads = server.mount(contract.experiments.queryExperimentData, { body: emptyAnswer });

      renderWithTooLong();

      expect(await screen.findByText("errors.noData")).toBeInTheDocument();
      expect(reads.calls.some((call) => isBucketRead(call.body))).toBe(true);
      expect(notice()).toBeInTheDocument();
    });

    it("names a filter of its own its zoomed read leaves out once it draws", async () => {
      mountTable(80_000);

      renderWithTooLong();

      await waitFor(() => expect(renderedProps().data[0]?.x).toHaveLength(4));
      expect(notice()).toBeInTheDocument();
    });
  });

  describe("with no colorMode saved", () => {
    function scatterColouredBy(colorColumn: string) {
      return buildViz({
        chartType: "scatter",
        config: { showLegend: true },
        dataConfig: {
          tableName: "readings",
          dataSources: [
            { tableName: "readings", columnName: "time", role: "x" },
            { tableName: "readings", columnName: "load", role: "y" },
            { tableName: "readings", columnName: colorColumn, role: "color" },
          ],
        },
      });
    }

    const rows = [
      { time: 1, load: 10, genotype: "WT", temp: 23.7 },
      { time: 2, load: 20, genotype: "mutant", temp: 36.3 },
    ];

    beforeEach(() => {
      server.mount(contract.experiments.getExperimentTableColumns, {
        body: {
          columns: [
            { name: "time", type_name: "INT", type_text: "INT" },
            { name: "load", type_name: "DOUBLE", type_text: "DOUBLE" },
            { name: "genotype", type_name: "STRING", type_text: "STRING" },
            { name: "temp", type_name: "DOUBLE", type_text: "DOUBLE" },
          ],
        },
      });
    });

    it("splits a text colour column into one series per value", async () => {
      render(
        <CartesianRenderer
          visualization={scatterColouredBy("genotype")}
          experimentId="exp-1"
          data={rows}
          defaultTraceType="scatter"
          supportsContinuousColor
        />,
      );

      await waitFor(() => {
        expect(renderedProps().data.map((s) => s.name)).toEqual(
          expect.arrayContaining(["WT", "mutant"]),
        );
      });
    });

    it("keeps one gradient series for a numeric colour column", async () => {
      render(
        <CartesianRenderer
          visualization={scatterColouredBy("temp")}
          experimentId="exp-1"
          data={rows}
          defaultTraceType="scatter"
          supportsContinuousColor
        />,
      );

      await waitFor(() => {
        expect(renderedProps().data).toHaveLength(1);
      });
      expect(renderedProps().data[0].name).toBe("load");
    });
  });
});

describe("timed readings on the X axis", () => {
  const rows = [
    { __openjii_reading_series: "burst", __openjii_reading_time: 5, __openjii_reading_value: 10 },
    { __openjii_reading_series: "", time: "2026-01-01", load: 3 },
  ];
  it.each([
    ["line", "date"],
    ["line", "category"],
    ["scatter", "date"],
    ["scatter", "category"],
  ] as const)(
    "uses a linear axis for mixed %s series after clearing a %s X",
    (chartType, xAxisType) => {
      const viz = buildViz({ chartType, config: { xAxisType } });
      viz.dataConfig.dataSources[0].columnName = "";
      viz.dataConfig.dataSources.push({
        role: "y",
        tableName: "readings",
        columnName: "burst",
        timedList: true,
      });
      render(
        <CartesianRenderer
          defaultTraceType={chartType}
          visualization={viz}
          experimentId="exp-1"
          data={[...rows, { __openjii_reading_series: "", load: 4 }]}
        />,
      );
      expect(renderedProps().data.map((series) => series.x)).toEqual([[0, 1], [5]]);
      expect(renderedConfig().xAxisType).toBe("linear");
    },
  );

  it("keeps a timed-only log axis with an empty second Y and no X", () => {
    const viz = buildViz({
      config: { xAxisType: "log" },
      dataConfig: {
        tableName: "readings",
        dataSources: [
          { role: "y", tableName: "readings", columnName: "burst", timedList: true },
          { role: "y", tableName: "readings", columnName: "" },
        ],
      },
    });
    render(
      <CartesianRenderer
        defaultTraceType="line"
        visualization={viz}
        experimentId="exp-1"
        data={[rows[0]]}
      />,
    );
    expect(renderedProps().data[0].x).toEqual([5]);
    expect(renderedConfig().xAxisType).toBe("log");
  });

  it.each([
    ["date", "time", "linear", ""],
    ["category", "time", "linear", ""],
    ["log", "Elapsed", "log", "Elapsed"],
  ] as const)(
    "resolves the shared %s axis for timed-only and mixed series",
    async (xAxisType, xAxisTitle, type, title) => {
      server.mount(contract.experiments.getExperimentTableColumns, {
        body: { columns: [{ name: "time", type_name: "DOUBLE", type_text: "DOUBLE" }] },
      });
      const viz = buildViz({ config: { xAxisType, xAxisTitle } });
      viz.dataConfig.dataSources.push({
        role: "y",
        tableName: "readings",
        columnName: "burst",
        timedList: true,
      });
      const timed = {
        ...viz,
        dataConfig: {
          ...viz.dataConfig,
          dataSources: viz.dataConfig.dataSources.filter((source) => source.columnName !== "load"),
        },
      };
      const { rerender } = render(
        <CartesianRenderer
          defaultTraceType="line"
          visualization={timed}
          experimentId="exp-1"
          data={rows}
        />,
      );
      expect(renderedProps().data[0].x).toEqual([5]);
      expect(renderedConfig()).toMatchObject({ xAxisType: type, xAxisTitle: title });
      rerender(
        <CartesianRenderer
          defaultTraceType="line"
          visualization={viz}
          experimentId="exp-1"
          data={[rows[0], { ...rows[1], time: 10 }]}
        />,
      );
      await waitFor(() => expect(renderedProps().data).toHaveLength(2));
      expect(renderedConfig()).toMatchObject({
        xAxisType: xAxisType === "date" ? "linear" : xAxisType,
        xAxisTitle,
      });
    },
  );
});

describe("resolved reading scale", () => {
  beforeEach(() => {
    server.mount(contract.experiments.getExperimentTables, {
      body: [createExperimentTable({ identifier: "readings", totalRows: 10_000 })],
    });
    server.mount(contract.experiments.getExperimentTableColumns, {
      body: { columns: [{ name: "time", type_name: "TIMESTAMP", type_text: "TIMESTAMP" }] },
    });
  });

  const start = Date.UTC(2025, 10, 27, 9);
  const timed = { role: "y", tableName: "readings", columnName: "burst", timedList: true } as const;
  const point = (time: number) => ({
    __openjii_reading_series: "burst",
    __openjii_reading_time: time,
    __openjii_reading_value: time % 17,
  });

  it.each([
    ["", undefined, "linear", true],
    ["STRING", "Site 12", "category", true],
    ["DOUBLE", 25, "linear", true],
    ["DOUBLE", String(start), "linear", false],
    ["DOUBLE", String(start), "date", false],
  ] as const)(
    "checks ordinary %s X (%s) beside Unix times on %s",
    async (type, time, xAxisType, warn) => {
      server.mount(contract.experiments.getExperimentTableColumns, {
        body: { columns: [{ name: "time", type_name: type, type_text: type }] },
      });
      const viz = buildViz({ config: { xAxisType } });
      if (!type) viz.dataConfig.dataSources.shift();
      viz.dataConfig.dataSources.push(timed);
      render(
        <CartesianRenderer
          visualization={viz}
          experimentId="exp-1"
          defaultTraceType="line"
          data={[{ __openjii_reading_series: "", time, load: 5 }, point(start)]}
        />,
      );
      await waitFor(() => expect(screen.queryByText("errors.loadingData")).toBeNull());
      expect(!!screen.queryByText("workspace.charts.readingNeedsTimestamp")).toBe(warn);
      const expected = xAxisType === "date" ? new Date(start).toISOString() : start;
      expect(renderedProps().data.map((s) => s.x)).toEqual([
        [warn ? (time ?? 0) : expected],
        [expected],
      ]);
    },
  );

  it.each([
    { kind: "none", type: "", values: [undefined] },
    { kind: "numeric epoch", type: "BIGINT", values: [String(start)] },
    { kind: "numeric other", type: "DOUBLE", values: [250] },
    { kind: "numeric mixed", type: "DOUBLE", values: [start, 250] },
    { kind: "text timestamp", type: "STRING", values: [new Date(start).toISOString(), "250"] },
    { kind: "other text", type: "STRING", values: ["Site 12", "250"] },
    { kind: "temporal", type: "TIMESTAMP", values: ["2025-11-27 09:00:00"] },
  ])("never passes numbers to a date axis with $kind X", async ({ kind, type, values }) => {
    server.mount(contract.experiments.getExperimentTableColumns, {
      body: { columns: [{ name: "time", type_name: type, type_text: type }] },
    });
    const chart = (xAxisType: "linear" | "log" | "date" | "category", times: number[]) => {
      const viz = buildViz({ config: { xAxisType } });
      if (!type) viz.dataConfig.dataSources.shift();
      viz.dataConfig.dataSources.push(timed);
      const parents = values.map((time) => ({ __openjii_reading_series: "", time, load: 5 }));
      return (
        <CartesianRenderer
          visualization={viz}
          experimentId="exp-1"
          defaultTraceType="line"
          data={[...parents, ...times.map(point)]}
        />
      );
    };
    const { rerender } = render(chart("linear", [start]));
    await waitFor(() => expect(screen.queryByText("errors.loadingData")).toBeNull());
    for (const saved of ["linear", "log", "category", "date"] as const) {
      for (const times of [[start], [250], [start, 250]]) {
        rerender(chart(saved, times));
        const { config, data } = renderedProps();
        const label = `${kind} / ${saved} / ${times.join(", ")}`;
        expect(data, label).toHaveLength(2);
        if (config.xAxisType === "date") {
          expect(
            data.flatMap((s) => s.x).every((x) => x === null || typeof x === "string"),
            label,
          ).toBe(true);
          expect(data[1].x, label).toEqual([new Date(start).toISOString()]);
          if (kind === "text timestamp")
            expect(data[0].x).toEqual([new Date(start).toISOString(), null]);
        }
        if (kind === "other text" && saved === "date" && times[0] === start && times.length === 1) {
          expect(config.xAxisType).toBe("date");
          expect(data[0].x).toEqual([null, null]);
        }
      }
    }
  });

  it("uses a numeric fallback and shows UTC hover only for absolute X values", async () => {
    server.mount(contract.experiments.getExperimentTableColumns, {
      body: { columns: [{ name: "time", type_name: "DOUBLE", type_text: "DOUBLE" }] },
    });
    const viz = buildViz({ config: { xAxisType: "date" } });
    viz.dataConfig.dataSources.push(timed);
    render(
      <CartesianRenderer
        visualization={viz}
        experimentId="exp-1"
        defaultTraceType="scatter"
        data={[
          { __openjii_reading_series: "", time: start, load: 5 },
          point(start),
          { __openjii_reading_series: "", time: 250, load: 6 },
        ]}
      />,
    );
    await waitFor(() => expect(screen.queryByText("errors.loadingData")).toBeNull());
    expect(renderedConfig().xAxisType).toBe("linear");
    expect(renderedProps().data.map((s) => s.x)).toEqual([[start, 250], [start]]);
    const utc = new Date(start).toISOString();
    expect(renderedProps().data.map((s) => s.customdata)).toEqual([[utc, 250], [utc]]);
    expect(screen.getByText("workspace.charts.readingNeedsTimestamp")).toBeVisible();
  });

  it("shows a read error for a backend that returned only unexpanded rows", () => {
    const viz = buildViz({ dataConfig: { tableName: "readings", dataSources: [timed] } });
    render(
      <CartesianRenderer
        visualization={viz}
        experimentId="exp-1"
        defaultTraceType="line"
        data={[{ burst: [{ t: start, v: 5 }] }]}
      />,
    );
    expect(screen.getByText("errors.failedToLoadData")).toBeVisible();
  });

  it("reduces interleaved lists in ascending order and keeps both ends of each", () => {
    const viz = buildViz({
      dataConfig: { tableName: "readings", dataSources: [timed, { ...timed, columnName: "ref" }] },
    });
    const rows = Array.from({ length: 10000 }, (_, i) => [
      { ...point(start + i), __openjii_reading_series: "ref" },
      point(start + i),
    ]).flat();
    render(
      <CartesianRenderer
        visualization={viz}
        experimentId="exp-1"
        defaultTraceType="line"
        data={rows}
      />,
    );
    expect(renderedProps().data).toHaveLength(2);
    for (const { x } of renderedProps().data) {
      expect(x.length).toBeLessThan(10000);
      expect(x).toEqual([...x].sort());
      expect([x[0], x.at(-1)]).toEqual([
        new Date(start).toISOString(),
        new Date(start + 9999).toISOString(),
      ]);
    }
  });

  it("only converts vertical reference lines for a resolved reading date axis", () => {
    const vertical = { axis: "x", value: start, label: "Start" };
    const horizontal = { axis: "y", value: 9 };
    const sloped = { axis: "sloped", slope: 1, intercept: 2 };
    const config = { xAxisType: "date", referenceLines: [vertical, horizontal, sloped] };
    const { rerender } = render(
      <CartesianRenderer
        visualization={buildViz({ config })}
        experimentId="exp-1"
        defaultTraceType="line"
        data={[{ time: new Date(start).toISOString(), load: 5 }]}
      />,
    );
    expect(renderedConfig().referenceLines).toEqual([vertical, horizontal, sloped]);
    const viz = buildViz({
      config: {
        ...config,
        referenceLines: [
          ...config.referenceLines,
          { axis: "x", value: Number.MAX_VALUE },
          { axis: "x", value: Infinity },
        ],
      },
      dataConfig: { tableName: "readings", dataSources: [timed] },
    });
    rerender(
      <CartesianRenderer
        visualization={viz}
        experimentId="exp-1"
        defaultTraceType="line"
        data={[point(start)]}
      />,
    );
    expect(renderedConfig().referenceLines).toEqual([
      { ...vertical, value: "2025-11-27T09:00:00.000Z" },
      horizontal,
      sloped,
    ]);
  });

  it("keeps unsupported sloped lines out of bar charts", () => {
    const viz = buildViz({
      chartType: "bar",
      config: { referenceLines: [{ axis: "sloped", slope: 1, intercept: 2 }] },
    });
    render(
      <CartesianRenderer
        visualization={viz}
        experimentId="exp-1"
        defaultTraceType="bar"
        data={[{ time: 1, load: 5 }]}
      />,
    );
    expect(renderedConfig().referenceLines).toEqual([]);
  });

  it("shows loading and sends no provisional data before the mixed X type arrives", async () => {
    cartesianChart.mockClear();
    const viz = buildViz();
    viz.dataConfig.dataSources.push(timed);
    render(
      <CartesianRenderer
        visualization={viz}
        experimentId="exp-1"
        defaultTraceType="line"
        data={[
          { __openjii_reading_series: "", time: "2025-11-27 09:00:00", load: 5 },
          point(start),
        ]}
      />,
    );
    expect(screen.getByText("errors.loadingData")).toBeVisible();
    expect(cartesianChart).not.toHaveBeenCalled();
    await waitFor(() => expect(cartesianChart).toHaveBeenCalled());
    expect(renderedProps().data.map((s) => s.x)).toEqual([
      ["2025-11-27T09:00:00.000Z"],
      ["2025-11-27T09:00:00.000Z"],
    ]);
  });

  it.each(["date", "category", "log", "linear"] as const)(
    "uses timestamp text on a STRING column only for Date (saved %s)",
    async (xAxisType) => {
      server.mount(contract.experiments.getExperimentTableColumns, {
        body: { columns: [{ name: "time", type_name: "STRING", type_text: "STRING" }] },
      });
      const viz = buildViz({ config: { xAxisType } });
      viz.dataConfig.dataSources.push(timed);
      const text = "2025-11-27T10:00:00+01:00";
      const utc = new Date(start).toISOString();
      render(
        <CartesianRenderer
          visualization={viz}
          experimentId="exp-1"
          defaultTraceType="line"
          data={[
            { __openjii_reading_series: "", time: null, load: 2 },
            { __openjii_reading_series: "", time: text, load: 5 },
            point(start),
          ]}
        />,
      );
      await waitFor(() => expect(screen.queryByText("errors.loadingData")).toBeNull());
      expect(renderedConfig().xAxisType).toBe(xAxisType);
      expect(renderedProps().data.map((s) => s.x)).toEqual(
        xAxisType === "date" ? [[null, utc], [utc]] : [[null, text], [start]],
      );
    },
  );

  it.each([
    ["line", "9"],
    ["line", "09"],
    ["scatter", "9"],
    ["scatter", "09"],
  ] as const)("draws a %s of text timestamps with hour %s on the Date axis", async (type, hour) => {
    server.mount(contract.experiments.getExperimentTableColumns, {
      body: { columns: [{ name: "time", type_name: "STRING", type_text: "STRING" }] },
    });
    const viz = buildViz({ config: { xAxisType: "date" } });
    viz.dataConfig.dataSources.push(timed);
    render(
      <CartesianRenderer
        visualization={viz}
        experimentId="exp-1"
        defaultTraceType={type}
        data={[
          { __openjii_reading_series: "", time: `2025-11-27 ${hour}:00:00`, load: 2 },
          { __openjii_reading_series: "", time: `2025-11-27 ${hour}:02:00`, load: 5 },
          point(start),
        ]}
      />,
    );
    await waitFor(() => expect(screen.queryByText("errors.loadingData")).toBeNull());
    expect(renderedConfig().xAxisType).toBe("date");
    expect(renderedProps().data.map((series) => series.x)).toEqual([
      ["2025-11-27T09:00:00.000Z", "2025-11-27T09:02:00.000Z"],
      ["2025-11-27T09:00:00.000Z"],
    ]);
    expect(screen.queryByText("workspace.charts.readingNeedsTimestamp")).not.toBeInTheDocument();
  });

  it("resets zoom when the reading mode changes on the same UTC axis", async () => {
    const viz = buildViz();
    const [x, scalar] = viz.dataConfig.dataSources;
    const rows = Array.from({ length: 10_000 }, (_, i) => point(start + i));
    const chart = (include: boolean) => (
      <CartesianRenderer
        visualization={{
          ...viz,
          dataConfig: { ...viz.dataConfig, dataSources: include ? [x, timed, scalar] : [x, timed] },
        }}
        experimentId="exp-1"
        defaultTraceType="line"
        data={
          include
            ? [
                ...rows,
                { __openjii_reading_series: "", time: new Date(start).toISOString(), load: 5 },
              ]
            : rows
        }
      />
    );
    const { rerender } = render(chart(true));
    await waitFor(() => expect(renderedConfig().xAxisType).toBe("date"));
    const revision = renderedProps().uirevision;
    act(() => renderedProps().onRelayout?.({ "xaxis.range": [start + 10, start + 20] }));
    expect(renderedProps().data[0].x).toHaveLength(13);
    rerender(chart(false));
    expect(renderedConfig().xAxisType).toBe("date");
    expect(renderedProps().uirevision).not.toBe(revision);
    expect(renderedProps().data[0].x[0]).toBe(new Date(start).toISOString());
  });

  it("uses the displayed scale for log zoom, reset and fallback to a linear axis", () => {
    const viz = buildViz({
      config: { xAxisType: "log" },
      dataConfig: { tableName: "readings", dataSources: [timed] },
    });
    const rows = Array.from({ length: 10_000 }, (_, i) => point(i + 1));
    const chart = (data: typeof rows) => (
      <CartesianRenderer
        visualization={viz}
        experimentId="exp-1"
        defaultTraceType="line"
        data={data}
      />
    );
    const { rerender } = render(chart(rows));
    const zoom = (event: Record<string, unknown>) => act(() => renderedProps().onRelayout?.(event));
    zoom({ "xaxis.range[0]": 3, "xaxis.range[1]": 3.301 });
    expect(renderedProps().data[0].x).toEqual(Array.from({ length: 1002 }, (_, i) => i + 999));
    zoom({ "xaxis.autorange": true });
    expect(renderedProps().data[0].x.at(-1)).toBe(10_000);
    zoom({ "xaxis.range": [2, 3] });
    expect(renderedProps().data[0].x).toHaveLength(903);
    rerender(chart([...rows, point(start)]));
    expect(renderedConfig().xAxisType).toBe("linear");
    expect(renderedProps().data[0].x.at(-1)).toBe(start);
    zoom({ "xaxis.range": [2, 3] });
    expect(renderedProps().data[0].x).toEqual([1, 2, 3, 4]);
  });

  it.each([true, false])("zooms a log facet with shared X = %s", (facetSharedX) => {
    const viz = buildViz({
      config: { xAxisType: "log", facetSharedX },
      dataConfig: {
        tableName: "readings",
        dataSources: [timed, { tableName: "readings", role: "facet", columnName: "site" }],
      },
    });
    const data = ["A", "B"].flatMap((site) =>
      Array.from({ length: 10_000 }, (_, i) => ({ ...point(i + 1), site })),
    );
    render(
      <CartesianRenderer
        visualization={viz}
        experimentId="exp-1"
        defaultTraceType="line"
        data={data}
      />,
    );
    act(() => renderedProps().onRelayout?.({ "xaxis2.range": [2, 3] }));
    expect(renderedProps().data.map((s) => s.x.at(-1))).toEqual([
      facetSharedX ? 1001 : 10_000,
      1001,
    ]);
    act(() => renderedProps().onRelayout?.({ "xaxis2.autorange": true }));
    expect(renderedProps().data.map((s) => s.x.at(-1))).toEqual([10_000, 10_000]);
  });

  it("reduces and zooms a long date series with an unplaceable leading gap", () => {
    const viz = buildViz({ dataConfig: { tableName: "readings", dataSources: [timed] } });
    const rows = [
      { ...point(0), __openjii_reading_value: null },
      ...Array.from({ length: 50_000 }, (_, i) => point(start + i)),
    ];
    render(
      <CartesianRenderer
        visualization={viz}
        experimentId="exp-1"
        defaultTraceType="line"
        data={rows}
      />,
    );
    expect(renderedProps().data[0].x.length).toBeLessThan(50_000);
    expect(renderedProps().data[0].x[0]).toBe(new Date(start).toISOString());
    act(() =>
      renderedProps().onRelayout?.({
        "xaxis.range": ["2025-11-27 09:00:00.010", "2025-11-27 09:00:00.020"],
      }),
    );
    expect(renderedProps().data[0].x).toHaveLength(13);
  });

  it("resets the retained number range on a switch to dates and zooms in UTC", async () => {
    const viz = buildViz({ dataConfig: { tableName: "readings", dataSources: [timed] } });
    const chart = (origin: number) => (
      <CartesianRenderer
        visualization={viz}
        experimentId="exp-1"
        defaultTraceType="line"
        data={Array.from({ length: 10_000 }, (_, i) => point(origin + i))}
      />
    );
    const { rerender } = render(chart(0));
    const numericRevision = renderedProps().uirevision;
    expect(renderedConfig().xAxisType).toBe("linear");
    act(() => renderedProps().onRelayout?.({ "xaxis.range": [10, 20] }));
    expect(renderedProps().data[0].x).toHaveLength(13);
    rerender(chart(start));
    expect(renderedConfig().xAxisType).toBe("date");
    expect(renderedProps().uirevision).not.toBe(numericRevision);
    expect(renderedProps().data[0].x.at(-1)).toBe(new Date(start + 9999).toISOString());
    act(() =>
      renderedProps().onRelayout?.({
        "xaxis.range": ["2025-11-27 09:00:00.010", "2025-11-27 09:00:00.020"],
      }),
    );
    const zoomed = renderedProps().data[0];
    expect(zoomed.x).toHaveLength(13);
    expect(zoomed.customdata).toEqual(zoomed.x);
    await userEvent.click(screen.getByRole("button", { name: "charts.showAllPoints" }));
    expect(renderedProps().data[0].x).toHaveLength(10_000);
    expect(renderedProps().data[0].x[1]).toBe("2025-11-27T09:00:00.001Z");
  });

  it("shows a number axis and notice when list times disagree", () => {
    const viz = buildViz({
      config: { xAxisType: "log" },
      dataConfig: { tableName: "readings", dataSources: [timed] },
    });
    render(
      <CartesianRenderer
        visualization={viz}
        experimentId="exp-1"
        defaultTraceType="line"
        data={[point(250), point(start)]}
      />,
    );
    expect(renderedConfig().xAxisType).toBe("linear");
    expect(screen.getByText("workspace.charts.readingMixedTimes")).toBeVisible();
  });

  it("converts temporal X to milliseconds only for an incompatible list", async () => {
    const viz = buildViz({ config: { xAxisType: "date" } });
    viz.dataConfig.dataSources.push(timed);
    const chart = (time: number) => (
      <CartesianRenderer
        visualization={viz}
        experimentId="exp-1"
        defaultTraceType="scatter"
        data={[{ __openjii_reading_series: "", time: "2025-11-27 09:00:00", load: 5 }, point(time)]}
      />
    );
    const { rerender } = render(chart(1000));
    expect(await screen.findByText("workspace.charts.readingMixedTimes")).toBeVisible();
    expect(renderedConfig().xAxisType).toBe("linear");
    expect(renderedProps().data.map((s) => s.x)).toEqual([[start], [1000]]);
    rerender(chart(start));
    expect(renderedConfig().xAxisType).toBe("date");
    expect(screen.queryByText("workspace.charts.readingMixedTimes")).toBeNull();
    expect(renderedProps().data[0].x).toEqual(renderedProps().data[1].x);
  });
});
