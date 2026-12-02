import {
  createExperimentDataTable,
  createFilterWidget,
  createVisualization,
} from "@/test/factories";
import type { SpyCall } from "@/test/msw/mount";
import { server } from "@/test/msw/server";
import { render as renderWithApp, screen } from "@/test/test-utils";
import type { ReactElement } from "react";
import { beforeAll, describe, expect, it, vi } from "vitest";

import { contract } from "@repo/api/contract";
import { zExperimentDataReadBody } from "@repo/api/domains/experiment/data/experiment-data.schema";
import { createInstance, I18nextProvider } from "@repo/i18n/client";
import translations from "@repo/i18n/locales/en-US/experimentVisualizations.json";
import * as PlotlyModule from "@repo/ui/components/charts/plotly-chart";

import { DashboardFiltersProvider } from "../../../../experiment-dashboards/dashboard-filters-context";
import { ProvidedChartRead } from "../../provided-read-context";
import { TraceRenderer } from "./renderer";
import { TRACE_MAX_CURVES, TRACE_MAX_SAMPLES } from "./transform";

vi.mock("@repo/ui/components/charts/plotly-chart", async (importOriginal) => ({
  ...(await importOriginal<typeof PlotlyModule>()),
  PlotlyChart: vi.fn(() => <div data-testid="plotly-chart" />),
}));
vi.unmock("@repo/i18n");
vi.unmock("@repo/i18n/client");

const TABLE = "readings";
const i18n = createInstance();
const readOf = (call: SpyCall | undefined) => zExperimentDataReadBody.parse(call?.body);

beforeAll(async () => {
  await i18n.init({
    lng: "en-US",
    resources: { "en-US": { experimentVisualizations: translations } },
    defaultNS: "experimentVisualizations",
    interpolation: { escapeValue: false },
  });
});

function render(element: ReactElement) {
  return renderWithApp(<I18nextProvider i18n={i18n}>{element}</I18nextProvider>);
}

function trace(times?: string) {
  return createVisualization({
    chartType: "trace",
    chartFamily: "scientific",
    dataConfig: {
      tableName: TABLE,
      dataSources: [
        { role: "values", tableName: TABLE, columnName: "signal" },
        { role: "times", tableName: TABLE, columnName: times ?? "" },
      ],
    },
  });
}

describe("TraceRenderer", () => {
  it("uses the dashboard filter in the read and shows the row-cap notice", async () => {
    const filter = createFilterWidget({
      config: {
        tableName: TABLE,
        column: "device_id",
        operator: "equals",
        defaultValue: "sensor-2",
      },
    });
    const read = server.mount(contract.experiments.queryExperimentData, {
      body: [
        createExperimentDataTable({
          name: TABLE,
          data: {
            columns: [],
            rows: [{ signal: "[1,2]" }, { signal: "[5,6]" }],
            totalRows: 50001,
            truncated: true,
          },
        }),
      ],
    });
    render(
      <DashboardFiltersProvider widgets={[filter]}>
        <TraceRenderer visualization={trace()} experimentId="exp-1" />
      </DashboardFiltersProvider>,
    );

    await screen.findByTestId("plotly-chart");
    expect(readOf(read.calls[0])).toMatchObject({
      columns: "signal",
      filters: [{ column: "device_id", operator: "equals", value: "sensor-2" }],
    });
    expect(readOf(read.calls[0]).orderBy).toBeUndefined();
    expect(screen.getByText(/^Showing 2 of 50,001 rows/)).toBeInTheDocument();

    const plot = vi.mocked(PlotlyModule.PlotlyChart).mock.lastCall?.[0];
    expect(plot?.layout.xaxis).toMatchObject({
      type: "linear",
      title: { text: "Sample" },
    });
    expect(plot?.data).toEqual([
      expect.objectContaining({
        type: "scattergl",
        mode: "lines",
        opacity: 0.3,
        x: [0, 1, null, 0, 1],
        y: [1, 2, null, 5, 6],
        customdata: [1, 1, null, 2, 2],
        hovertemplate: "(%{x}, %{y})<extra>Measurement %{customdata}</extra>",
      }),
    ]);
  });

  it("explains why paired values use their own times even when Times was selected", async () => {
    render(
      <TraceRenderer
        visualization={trace("other_time")}
        experimentId="exp-1"
        data={[
          {
            signal: '[{"t":"1700000000000","v":"1.0"},{"t":"1700000000100","v":"4.0"}]',
            other_time: "[5,10]",
          },
        ]}
      />,
    );

    await screen.findByTestId("plotly-chart");
    expect(screen.getByText(translations.workspace.shelves.traceEmbeddedTimes)).toBeInTheDocument();
    const plot = vi.mocked(PlotlyModule.PlotlyChart).mock.lastCall?.[0];
    expect(plot?.layout.xaxis).toMatchObject({ type: "date" });
    expect(plot?.data[0]).toMatchObject({
      x: ["2023-11-14T22:13:20.000Z", "2023-11-14T22:13:20.100Z"],
      y: [1, 4],
    });
  });

  it("shows a date axis for a separate epoch millisecond column", async () => {
    render(
      <TraceRenderer
        visualization={trace("epoch")}
        experimentId="exp-1"
        data={[{ signal: "[4,5]", epoch: '[1700000000000,"1700000000100"]' }]}
      />,
    );

    await screen.findByTestId("plotly-chart");
    const plot = vi.mocked(PlotlyModule.PlotlyChart).mock.lastCall?.[0];
    expect(
      screen.queryByText(translations.workspace.charts.traceMixedTimes),
    ).not.toBeInTheDocument();
    expect(plot?.layout.xaxis).toMatchObject({ type: "date", title: { text: "epoch" } });
    expect(plot?.data[0]).toMatchObject({
      x: ["2023-11-14T22:13:20.000Z", "2023-11-14T22:13:20.100Z"],
      y: [4, 5],
    });
  });

  it("shows exact UTC timestamps and a notice alongside elapsed values and read truncation", async () => {
    render(
      <ProvidedChartRead truncation={{ shown: 3, total: 10 }}>
        <TraceRenderer
          visualization={trace("time")}
          experimentId="exp-1"
          data={[
            { signal: "[1,2]", time: "[0,20]" },
            {
              signal: "[3,6]",
              time: '[1772359200000,"2026-03-01T11:00:01.123+01:00"]',
            },
            { signal: "[9]", time: '["1999-12-31 23:59:59"]' },
          ]}
        />
      </ProvidedChartRead>,
    );

    await screen.findByTestId("plotly-chart");
    expect(screen.getByText(translations.workspace.charts.traceMixedTimes)).toBeInTheDocument();
    expect(screen.getByText(/^Showing 3 of 10 rows/)).toBeInTheDocument();
    const plot = vi.mocked(PlotlyModule.PlotlyChart).mock.lastCall?.[0];
    expect(plot?.layout.xaxis?.type).toBe("linear");
    expect(plot?.data).toEqual([
      expect.objectContaining({
        mode: "lines",
        x: [0, 20, null, 1772359200000, 1772359201123],
        text: ["0", "20", "", "2026-03-01T10:00:00.000Z", "2026-03-01T10:00:01.123Z"],
        customdata: [1, 1, null, 2, 2],
        hovertemplate: "(%{text}, %{y})<extra>Measurement %{customdata}</extra>",
      }),
      expect.objectContaining({
        mode: "markers",
        x: [946684799000],
        text: ["1999-12-31T23:59:59.000Z"],
        customdata: [3],
      }),
    ]);
  });

  it("labels device-relative paired times with t on a numeric axis", async () => {
    render(
      <TraceRenderer
        visualization={trace()}
        experimentId="exp-1"
        data={[{ signal: '[{"t":5,"v":1},{"t":20,"v":4}]' }]}
      />,
    );
    await screen.findByTestId("plotly-chart");
    expect(vi.mocked(PlotlyModule.PlotlyChart).mock.lastCall?.[0].layout.xaxis).toMatchObject({
      type: "linear",
      title: { text: "t" },
    });
  });

  it("draws a marker for an isolated sample beyond a gap on a curve", async () => {
    render(
      <TraceRenderer
        visualization={trace()}
        experimentId="exp-1"
        data={[{ signal: "[1,2,null,99]" }]}
      />,
    );

    await screen.findByTestId("plotly-chart");
    expect(vi.mocked(PlotlyModule.PlotlyChart).mock.lastCall?.[0].data).toEqual([
      expect.objectContaining({ mode: "lines", connectgaps: false, x: [0, 1], y: [1, 2] }),
      expect.objectContaining({ mode: "markers", x: [3], y: [99], customdata: [1] }),
    ]);
  });

  it("reports the count of mixed-shape rows skipped alongside the row-cap notice", async () => {
    render(
      <ProvidedChartRead truncation={{ shown: 5, total: 10 }}>
        <TraceRenderer
          visualization={trace()}
          experimentId="exp-1"
          data={[
            { signal: "[1,2]" },
            { signal: "[3,4]" },
            { signal: '[{"t":5,"v":6}]' },
            { signal: '[{"t":7,"v":8}]' },
            { signal: '[{"t":9,"v":10}]' },
          ]}
        />
      </ProvidedChartRead>,
    );

    await screen.findByTestId("plotly-chart");
    expect(
      screen.getByText(
        "2 rows skipped because they have no usable samples or use a different sample format.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByText(/^Showing 5 of 10 rows/)).toBeInTheDocument();
    expect(vi.mocked(PlotlyModule.PlotlyChart).mock.lastCall?.[0].data).toEqual([
      expect.objectContaining({ mode: "markers", customdata: [3, 4, 5] }),
    ]);
  });

  it("shows the drawing limit independently of the read limit", async () => {
    const data = Array.from({ length: TRACE_MAX_CURVES + 1 }, () => ({ signal: "[1,2]" }));
    render(
      <ProvidedChartRead truncation={{ shown: data.length, total: 50001 }}>
        <TraceRenderer visualization={trace()} experimentId="exp-1" data={data} />
      </ProvidedChartRead>,
    );

    await screen.findByTestId("plotly-chart");
    expect(screen.getByText(/^Showing 4,001 of 50,001 rows/)).toBeInTheDocument();
    expect(screen.getByText(/^1 curve exceeds this chart's drawing limit/)).toBeInTheDocument();
  });

  it("shows the drawing limit when the only curve is too large", () => {
    render(
      <TraceRenderer
        visualization={trace()}
        experimentId="exp-1"
        data={[{ signal: Array.from({ length: TRACE_MAX_SAMPLES + 1 }, () => 1) }]}
      />,
    );

    expect(screen.getByText(translations.errors.noData)).toBeInTheDocument();
    expect(screen.getByText(/^1 curve exceeds this chart's drawing limit/)).toBeInTheDocument();
  });

  it("shows truncation even if the returned rows contain no drawable samples", () => {
    render(
      <ProvidedChartRead truncation={{ shown: 1, total: 10 }}>
        <TraceRenderer visualization={trace()} experimentId="exp-1" data={[{ signal: "[]" }]} />
      </ProvidedChartRead>,
    );

    expect(screen.getByText(translations.errors.noData)).toBeInTheDocument();
    expect(screen.getByText(/^Showing 1 of 10 rows/)).toBeInTheDocument();
    expect(screen.getByText(/^1 row skipped because it has no usable samples/)).toBeInTheDocument();
    expect(screen.queryByTestId("plotly-chart")).not.toBeInTheDocument();
  });
});
