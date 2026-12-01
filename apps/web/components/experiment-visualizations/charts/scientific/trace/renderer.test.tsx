import { PlotlyChart } from "@/components/charts/plotly-chart";
import {
  createExperimentDataTable,
  createFilterWidget,
  createVisualization,
} from "@/test/factories";
import { server } from "@/test/msw/server";
import { render, screen } from "@/test/test-utils";
import { describe, expect, it, vi } from "vitest";

import { contract } from "@repo/api/contract";

import { DashboardFiltersProvider } from "../../../../experiment-dashboards/dashboard-filters-context";
import { ProvidedChartRead } from "../../provided-read-context";
import { TraceRenderer } from "./renderer";

vi.mock("@/components/charts/plotly-chart", () => ({
  PlotlyChart: vi.fn(() => <div data-testid="plotly-chart" />),
}));

const TABLE = "readings";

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
    expect(screen.getByText("charts.truncated")).toBeInTheDocument();

    const plot = vi.mocked(PlotlyChart).mock.lastCall?.[0];
    expect(plot?.layout.xaxis).toMatchObject({
      type: "linear",
      title: { text: "workspace.shelves.traceSample" },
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

    expect(screen.getByText("workspace.shelves.traceEmbeddedTimes")).toBeInTheDocument();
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

  it("shows truncation even if the returned rows contain no drawable samples", () => {
    render(
      <ProvidedChartRead truncation={{ shown: 1, total: 10 }}>
        <TraceRenderer visualization={trace()} experimentId="exp-1" data={[{ signal: "[]" }]} />
      </ProvidedChartRead>,
    );

    expect(screen.getByText("errors.noData")).toBeInTheDocument();
    expect(screen.getByText("charts.truncated")).toBeInTheDocument();
    expect(screen.queryByTestId("plotly-chart")).not.toBeInTheDocument();
  });
});
