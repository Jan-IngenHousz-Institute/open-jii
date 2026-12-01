import { PlotlyChart } from "@/components/charts/plotly-chart";
import {
  createExperimentDataTable,
  createFilterWidget,
  createVisualization,
} from "@/test/factories";
import { server } from "@/test/msw/server";
import { render as renderWithApp, screen } from "@/test/test-utils";
import type { ReactElement } from "react";
import { beforeAll, describe, expect, it, vi } from "vitest";

import { contract } from "@repo/api/contract";
import { createInstance, I18nextProvider } from "@repo/i18n/client";
import translations from "@repo/i18n/locales/en-US/experimentVisualizations.json";

import { DashboardFiltersProvider } from "../../../../experiment-dashboards/dashboard-filters-context";
import { ProvidedChartRead } from "../../provided-read-context";
import { TraceRenderer } from "./renderer";

vi.mock("@/components/charts/plotly-chart", () => ({
  PlotlyChart: vi.fn(() => <div data-testid="plotly-chart" />),
}));
vi.unmock("@repo/i18n");
vi.unmock("@repo/i18n/client");

const TABLE = "readings";
const i18n = createInstance();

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
    const read = server.mount(contract.experiments.getExperimentData, {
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
    expect(read.calls[0]?.query).toMatchObject({
      columns: "signal",
      filters: JSON.stringify([{ column: "device_id", operator: "equals", value: "sensor-2" }]),
    });
    expect(read.calls[0]?.query).not.toHaveProperty("orderBy");
    expect(screen.getByText(/^Showing 2 of 50,001 rows/)).toBeInTheDocument();

    const plot = vi.mocked(PlotlyChart).mock.lastCall?.[0];
    expect(plot?.layout.xaxis).toMatchObject({
      type: "linear",
      title: { text: "Sample" },
    });
    expect(plot?.data).toEqual([
      expect.objectContaining({
        type: "scattergl",
        mode: "lines",
        opacity: 0.3,
        x: [0, 1],
        y: [1, 2],
      }),
      expect.objectContaining({
        type: "scattergl",
        mode: "lines",
        opacity: 0.3,
        x: [0, 1],
        y: [5, 6],
      }),
    ]);
  });

  it("explains why paired values use their own times even when Times was selected", () => {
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

    expect(screen.getByText(translations.workspace.shelves.traceEmbeddedTimes)).toBeInTheDocument();
    const plot = vi.mocked(PlotlyChart).mock.lastCall?.[0];
    expect(plot?.layout.xaxis).toMatchObject({ type: "date" });
    expect(plot?.data[0]).toMatchObject({
      x: ["2023-11-14T22:13:20.000Z", "2023-11-14T22:13:20.100Z"],
      y: [1, 4],
    });
  });

  it("labels device-relative paired times with t on a numeric axis", () => {
    render(
      <TraceRenderer
        visualization={trace()}
        experimentId="exp-1"
        data={[{ signal: '[{"t":5,"v":1},{"t":20,"v":4}]' }]}
      />,
    );
    expect(vi.mocked(PlotlyChart).mock.lastCall?.[0].layout.xaxis).toMatchObject({
      type: "linear",
      title: { text: "t" },
    });
  });

  it("draws a marker for an isolated sample beyond a gap on a curve", () => {
    render(
      <TraceRenderer
        visualization={trace()}
        experimentId="exp-1"
        data={[{ signal: "[1,2,null,99]" }]}
      />,
    );

    expect(vi.mocked(PlotlyChart).mock.lastCall?.[0].data[0]).toMatchObject({
      mode: "lines+markers",
      connectgaps: false,
      marker: { size: [0, 0, 0, 5] },
      x: [0, 1, 2, 3],
      y: [1, 2, null, 99],
    });
  });

  it("reports the count of mixed-shape rows skipped alongside the row-cap notice", () => {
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

    expect(
      screen.getByText(
        "2 rows skipped because they have no usable samples or use a different sample format.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByText(/^Showing 5 of 10 rows/)).toBeInTheDocument();
    expect(vi.mocked(PlotlyChart).mock.lastCall?.[0].data).toHaveLength(3);
  });

  it("shows truncation even if the returned rows contain no drawable samples", () => {
    render(
      <ProvidedChartRead truncation={{ shown: 1, total: 10 }}>
        <TraceRenderer visualization={trace()} experimentId="exp-1" data={[{ signal: "[]" }]} />
      </ProvidedChartRead>,
    );

    expect(screen.getByText(translations.errors.noData)).toBeInTheDocument();
    expect(screen.getByText(/^Showing 1 of 10 rows/)).toBeInTheDocument();
    expect(screen.queryByTestId("plotly-chart")).not.toBeInTheDocument();
  });
});
