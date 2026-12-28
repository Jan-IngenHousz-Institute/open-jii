import { experimentAccessQueryKey } from "@/hooks/experiment/useExperimentAccess/experiment-access-query";
import {
  createAssistantChartPart,
  createAssistantTurn,
  createExperimentAccess,
  createExperimentDataTable,
  createVisualization,
} from "@/test/factories";
import { stubIntersectionObserver } from "@/test/intersection-observer";
import { server } from "@/test/msw/server";
import { fireEvent, render, screen, userEvent, waitFor, within } from "@/test/test-utils";
import { QueryClient } from "@tanstack/react-query";
import { useContext, useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { contract } from "@repo/api/contract";
import type {
  AssistantChartPart,
  AssistantSource,
} from "@repo/api/domains/assistant/assistant.schema";
import type { ExperimentChartDataConfig } from "@repo/api/domains/experiment/visualizations/experiment-visualizations.schema";
import { ChartFigureRegistration } from "@repo/ui/components/charts/figure-export-context";
import type * as PlotlyChartModule from "@repo/ui/components/charts/plotly-chart";
import type { PlotlyChartProps } from "@repo/ui/components/charts/plotly-chart";

import { AssistantAnswer } from "../assistant-answer";

const drawn = vi.hoisted(() => vi.fn<(props: PlotlyChartProps) => void>());

vi.mock("@repo/ui/components/charts/plotly-chart", async (importOriginal) => ({
  ...(await importOriginal<typeof PlotlyChartModule>()),
  // Reports its figure, as Plotly does once it has drawn.
  PlotlyChart: (props: PlotlyChartProps) => {
    drawn(props);
    const register = useContext(ChartFigureRegistration);
    useEffect(() => register?.({ render: vi.fn() }), [register]);
    return <div data-testid="plotly-chart" />;
  },
}));

type Column = ExperimentChartDataConfig["dataSources"][number];
type DataSource = Extract<AssistantSource, { kind: "data" }>;

const EXPERIMENT = "11111111-1111-4111-8111-111111111111";
const TURN = "22222222-2222-4222-8222-222222222222";
const TABLE = "measurements";
const TITLE = "Phi2 per treatment";
const reads = (role: Column["role"], columnName: string, more: Partial<Column> = {}): Column => ({
  ...{ tableName: TABLE, role, columnName },
  ...more,
});
const chartOf = (
  chartFamily: AssistantChartPart["chart"]["chartFamily"],
  chartType: AssistantChartPart["chart"]["chartType"],
  dataConfig: Omit<ExperimentChartDataConfig, "tableName">,
) =>
  createAssistantChartPart({
    experimentId: EXPERIMENT,
    chart: { chartFamily, chartType, dataConfig: { tableName: TABLE, ...dataConfig } },
  });
const BOX_PLOT = createAssistantChartPart({
  experimentId: EXPERIMENT,
  chart: { description: "One box per treatment." },
});

const ROWS = [
  { treatment: "Control", line: "A", light: 100, phi2: 0.7 },
  { treatment: "Heat", line: "B", light: 200, phi2: 0.4 },
];

const HEAT_TRIAL: DataSource = {
  ...{ kind: "data", title: "Heat trial", table: "Measurements" },
  path: `/platform/experiments/${EXPERIMENT}/data`,
  ...{ filters: [], filterEvaluatedAt: null, flagged: null, join: null, column: null },
  ...{ aggregation: null, rows: 2, totalRows: 2 },
};

interface DrawOptions {
  source?: DataSource;
  queryClient?: QueryClient;
}

const draw = (chart: AssistantChartPart, { source = HEAT_TRIAL, queryClient }: DrawOptions = {}) =>
  render(
    <AssistantAnswer
      turn={createAssistantTurn({
        id: TURN,
        state: "succeeded",
        answer: [
          { type: "source", number: 1, source },
          chart,
          { type: "text", text: "Heat lowers Phi2." },
        ],
        finishedAt: "2026-12-24T10:00:10.000Z",
      })}
    />,
    { queryClient },
  );

function mountRead(rows: Record<string, unknown>[] = ROWS) {
  const columns = Object.entries(rows[0]).map(([name, value]) => {
    const type = typeof value === "number" ? "DOUBLE" : "STRING";
    return { name, type_name: type, type_text: type };
  });
  server.mount(contract.experiments.getExperimentTableColumns, { body: { columns } });
  return server.mount(contract.experiments.queryExperimentData, {
    body: [
      createExperimentDataTable({
        name: TABLE,
        data: { columns, rows, totalRows: rows.length, truncated: false },
      }),
    ],
  });
}

const mountAccess = (access: Parameters<typeof createExperimentAccess>[0] = {}) =>
  server.mount(contract.experiments.getExperimentAccess, {
    body: createExperimentAccess({
      ...access,
      experiment: { id: EXPERIMENT, ...access.experiment },
    }),
  });

beforeEach(() => {
  drawn.mockClear();
  // A size at which a chart has a toolbar unless it is turned off.
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(
    new DOMRect(0, 0, 480, 288),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("a chart in an answer", () => {
  const MEANS = [
    { treatment: "Control", phi2_avg_s1: 0.7 },
    { treatment: "Heat", phi2_avg_s1: 0.4 },
  ];
  const averaged = {
    groupBy: [{ column: "treatment" }],
    functions: [{ column: "phi2", function: "avg" as const, alias: "phi2_avg_s1" }],
  };
  const AVERAGED: DataSource = {
    ...HEAT_TRIAL,
    aggregation: { ...averaged, functions: [{ column: "phi2", function: "avg" }] },
    totalRows: null,
  };

  it.each([
    [
      "line",
      chartOf("basic", "line", { dataSources: [reads("x", "light"), reads("y", "phi2")] }),
      ROWS,
      { x: [100, 200], y: [0.7, 0.4] },
    ],
    [
      "scatter",
      chartOf("basic", "scatter", { dataSources: [reads("x", "light"), reads("y", "phi2")] }),
      ROWS,
      { x: [100, 200], y: [0.7, 0.4] },
    ],
    [
      "bar",
      chartOf("basic", "bar", {
        dataSources: [reads("x", "treatment"), reads("y", "phi2", { aggregate: "avg" })],
        aggregation: averaged,
      }),
      MEANS,
      { x: ["Control", "Heat"], y: [0.7, 0.4] },
    ],
    ["box plot", BOX_PLOT, ROWS, { x: ["Control", "Heat"], y: [0.7, 0.4] }],
    [
      "histogram",
      chartOf("statistical", "histogram", { dataSources: [reads("y", "phi2")] }),
      ROWS,
      { x: [0.7, 0.4] },
    ],
    [
      "heatmap",
      chartOf("scientific", "heatmap", {
        dataSources: [reads("x", "treatment"), reads("y", "line"), reads("z", "phi2")],
      }),
      ROWS,
      {
        x: ["Control", "Heat"],
        y: ["A", "B"],
        z: [
          [0.7, NaN],
          [NaN, 0.4],
        ],
      },
    ],
  ])("draws a %s from the data as it is now", async (type, chart, rows, points) => {
    mountAccess();
    mountRead(rows);
    draw(chart, { source: type === "bar" ? AVERAGED : HEAT_TRIAL });

    await screen.findByTestId("plotly-chart");
    expect(drawn.mock.lastCall?.[0].data[0]).toMatchObject(points);
    expect(drawn.mock.lastCall?.[0].config?.displayModeBar).toBe(false);
    const card = within(screen.getByRole("figure"));
    expect(card.getByText(TITLE)).toBeInTheDocument();
    expect(card.getByText("chart.current")).toBeInTheDocument();
    expect(card.getByRole("button", { name: "sources.name:1:Heat trial" })).toBeInTheDocument();
  });

  it("reads and draws nothing until it comes into view", async () => {
    const { intersect } = stubIntersectionObserver();
    const access = createExperimentAccess({ experiment: { id: EXPERIMENT } });
    const queryClient = new QueryClient();
    queryClient.setQueryData(experimentAccessQueryKey(undefined, EXPERIMENT), access);
    const asked = mountAccess();
    const read = mountRead();
    draw(BOX_PLOT, { queryClient });

    await waitFor(() => expect(asked.called).toBe(true));
    // Whatever began to read its data by now would be waited for.
    await waitFor(() => expect(queryClient.isFetching()).toBe(0));
    expect(read.called).toBe(false);
    expect(screen.getByLabelText("chart.loading")).toBeInTheDocument();

    intersect(true);
    expect(await screen.findByTestId("plotly-chart")).toBeInTheDocument();
    expect(read.called).toBe(true);
  });

  it.each([403, 404])("shows no title or data when the experiment answers %i", async (status) => {
    server.mount(contract.experiments.getExperimentAccess, { status });
    const read = mountRead();
    draw(BOX_PLOT);

    expect(await screen.findByText("chart.noAccess")).toBeInTheDocument();
    expect(screen.queryByText(TITLE)).not.toBeInTheDocument();
    expect(read.called).toBe(false);
  });

  it("leaves the text readable when the chart cannot be drawn", async () => {
    vi.spyOn(console, "error").mockReturnValue();
    mountAccess();
    // A tab opened before a deploy can get a type it does not know.
    draw({ ...BOX_PLOT, chart: { ...BOX_PLOT.chart, chartType: "sunburst" as "line" } });

    expect(await screen.findByText("chart.failed")).toBeInTheDocument();
    expect(screen.getByText("Heat lowers Phi2.")).toBeInTheDocument();
  });

  it("opens the same chart large", async () => {
    mountAccess();
    mountRead();
    draw(BOX_PLOT);

    await userEvent.click(await screen.findByRole("button", { name: "chart.enlarge" }));
    const dialog = within(await screen.findByRole("dialog", { name: TITLE }));
    expect(await dialog.findByTestId("plotly-chart")).toBeInTheDocument();
    expect(drawn.mock.lastCall?.[0].config?.displayModeBar).toBe("hover");
    expect(dialog.getByText("One box per treatment.")).toBeInTheDocument();
    expect(screen.getAllByTestId("plotly-chart")).toHaveLength(1);
  });
});

describe("saving a chart", () => {
  it("saves it once with what it shows and then links to it", async () => {
    mountAccess({ isAdmin: true });
    mountRead();
    const save = server.mount(contract.experiments.createExperimentVisualization, {
      body: createVisualization({ id: "viz-9", experimentId: EXPERIMENT }),
    });
    draw(BOX_PLOT);

    const button = await screen.findByRole("button", { name: "chart.save" });
    fireEvent.click(button);
    fireEvent.click(button);

    expect(await screen.findByRole("link", { name: "chart.saved" })).toHaveAttribute(
      "href",
      `/en-US/platform/experiments/${EXPERIMENT}/analysis/visualizations/viz-9`,
    );
    expect(save.callCount).toBe(1);
    expect(save.params.id).toBe(EXPERIMENT);
    const { config, ...stored } = BOX_PLOT.chart;
    expect(save.body).toMatchObject(stored);
    expect(save.body).toMatchObject({ config });
  });

  it.each([
    ["may not manage the experiment", { isAdmin: false }],
    ["looks at an archived one", { isAdmin: true, experiment: { status: "archived" as const } }],
  ])("is not offered to someone who %s", async (_who, access) => {
    mountAccess(access);
    mountRead();
    draw(BOX_PLOT);

    await screen.findByTestId("plotly-chart");
    expect(screen.queryByRole("button", { name: "chart.save" })).not.toBeInTheDocument();
  });

  it("is not offered under a chart that cannot be drawn", async () => {
    mountAccess({ isAdmin: true });
    mountRead();
    server.mount(contract.experiments.queryExperimentData, { status: 400 });
    draw(BOX_PLOT);

    expect(await screen.findByText("errors.failedToLoadData")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "chart.save" })).not.toBeInTheDocument();
  });

  it("keeps the link to a saved chart after it was seen large", async () => {
    mountAccess({ isAdmin: true });
    mountRead();
    server.mount(contract.experiments.createExperimentVisualization, {
      body: createVisualization({ id: "viz-9", experimentId: EXPERIMENT }),
    });
    draw(BOX_PLOT);
    await userEvent.click(await screen.findByRole("button", { name: "chart.save" }));
    await screen.findByRole("link", { name: "chart.saved" });

    await userEvent.click(screen.getByRole("button", { name: "chart.enlarge" }));
    await userEvent.keyboard("{Escape}");
    expect(await screen.findByRole("link", { name: "chart.saved" })).toBeInTheDocument();
  });

  it("is not saved twice when the chat is opened again meanwhile", async () => {
    const queryClient = new QueryClient();
    mountAccess({ isAdmin: true });
    mountRead();
    const answer = Promise.withResolvers();
    const save = server.mount(contract.experiments.createExperimentVisualization, {
      body: createVisualization({ id: "viz-9", experimentId: EXPERIMENT }),
      unblock: answer.promise,
    });
    const first = draw(BOX_PLOT, { queryClient });
    await userEvent.click(await screen.findByRole("button", { name: "chart.save" }));
    await waitFor(() => expect(save.called).toBe(true));
    first.unmount();

    const second = draw(BOX_PLOT, { queryClient });
    expect(await screen.findByRole("button", { name: "chart.save" })).toBeDisabled();
    answer.resolve(undefined);
    expect(await screen.findByRole("link", { name: "chart.saved" })).toBeInTheDocument();
    second.unmount();

    draw(BOX_PLOT, { queryClient });
    expect(await screen.findByRole("link", { name: "chart.saved" })).toBeInTheDocument();
    expect(save.callCount).toBe(1);
  });

  it("can be tried again after it failed", async () => {
    mountAccess({ isAdmin: true });
    mountRead();
    const answer = Promise.withResolvers();
    const failed = server.mount(contract.experiments.createExperimentVisualization, {
      status: 500,
      unblock: answer.promise,
    });
    draw(BOX_PLOT);

    const button = await screen.findByRole("button", { name: "chart.save" });
    await userEvent.click(button);
    await waitFor(() => expect(failed.called).toBe(true));
    expect(button).toBeDisabled();
    answer.resolve(undefined);
    await waitFor(() => expect(button).toBeEnabled());

    server.mount(contract.experiments.createExperimentVisualization, {
      body: createVisualization({ id: "viz-9", experimentId: EXPERIMENT }),
    });
    await userEvent.click(button);
    expect(await screen.findByRole("link", { name: "chart.saved" })).toBeInTheDocument();
  });
});
