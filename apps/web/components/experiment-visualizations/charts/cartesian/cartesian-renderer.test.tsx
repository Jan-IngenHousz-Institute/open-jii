import {
  createExperimentDataTable,
  createExperimentTable,
  createVisualization,
} from "@/test/factories";
import type { SpyCall } from "@/test/msw/mount";
import { server } from "@/test/msw/server";
import { act, render, screen, userEvent, waitFor } from "@/test/test-utils";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { contract } from "@repo/api/contract";
import { zExperimentDataReadBody } from "@repo/api/domains/experiment/data/experiment-data.schema";
import { zExperimentChartDataConfig } from "@repo/api/domains/experiment/visualizations/experiment-visualizations.schema";
import type { PlotlyChartConfig } from "@repo/ui/components/charts/types";

import { BarRenderer } from "../basic/bar/renderer";
import { lineDefaultConfig } from "../basic/line/defaults";
import { sanitizeDataConfigForSave } from "../data/aggregation";
import { CartesianRenderer } from "./cartesian-renderer";

/** The read a request carried in its body. */
const readOf = (call: SpyCall | undefined) => zExperimentDataReadBody.parse(call?.body);

interface CartesianChartProps {
  config: PlotlyChartConfig;
  data: { x: unknown[]; y?: unknown[]; mode?: string; name?: string }[];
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
