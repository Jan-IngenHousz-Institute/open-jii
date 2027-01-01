import { createFilterWidget, createVisualization } from "@/test/factories";
import { render, screen, userEvent } from "@/test/test-utils";
import { describe, expect, it, vi } from "vitest";

import { DISTINCT_VALUES_MAX_LIMIT } from "@repo/api/domains/experiment/data/experiment-data.schema";

import { DashboardFiltersProvider } from "../../experiment-dashboards/dashboard-filters-context";
import { ChartConfigError, ChartFrame } from "./chart-frame";

const baseProps = {
  visualization: createVisualization({ id: "viz-1" }),
  experimentId: "exp-1",
  hasRows: true,
};

describe("ChartFrame", () => {
  it("renders the loading placeholder when isLoading", () => {
    render(
      <ChartFrame {...baseProps} isLoading error={undefined}>
        <div>chart-body</div>
      </ChartFrame>,
    );
    expect(screen.getByText("errors.loadingData")).toBeInTheDocument();
    expect(screen.queryByText("chart-body")).not.toBeInTheDocument();
  });

  it("renders the failure card when error is set, even if rows are present", () => {
    render(
      <ChartFrame {...baseProps} isLoading={false} error={new Error("boom")}>
        <div>chart-body</div>
      </ChartFrame>,
    );
    expect(screen.getByText("errors.failedToLoadData")).toBeInTheDocument();
    expect(screen.queryByText("chart-body")).not.toBeInTheDocument();
  });

  it("renders the no-data card when rows is empty and no other error", () => {
    render(
      <ChartFrame {...baseProps} isLoading={false} error={undefined} hasRows={false}>
        <div>chart-body</div>
      </ChartFrame>,
    );
    expect(screen.getByText("errors.noData")).toBeInTheDocument();
    expect(screen.queryByText("chart-body")).not.toBeInTheDocument();
  });

  it("names the missing series even when the read limit left no rows", () => {
    render(
      <ChartFrame
        {...baseProps}
        isLoading={false}
        error={undefined}
        hasRows={false}
        truncation={{ shown: 0, total: 10, missingSeries: ["burst"] }}
      >
        <div>chart-body</div>
      </ChartFrame>,
    );
    expect(screen.getByText(/charts.truncated.*charts.missingSeries/)).toBeInTheDocument();
  });

  it("keeps the same chart drawn, marked busy, while a new read refreshes it", () => {
    const { rerender } = render(
      <ChartFrame {...baseProps} isLoading={false} error={undefined}>
        <div>chart-body</div>
      </ChartFrame>,
    );
    const chart = screen.getByText("chart-body");

    rerender(
      <ChartFrame {...baseProps} isLoading={false} isRefreshing error={undefined}>
        <div>chart-body</div>
      </ChartFrame>,
    );

    expect(screen.getByText("chart-body")).toBe(chart);
    expect(chart.closest("[aria-busy]")).toHaveAttribute("aria-busy", "true");
  });

  it("renders children when not loading, no error, and rows are present", () => {
    render(
      <ChartFrame {...baseProps} isLoading={false} error={undefined}>
        <div>chart-body</div>
      </ChartFrame>,
    );
    expect(screen.getByText("chart-body")).toBeInTheDocument();
    expect(screen.queryByText("errors.loadingData")).not.toBeInTheDocument();
    expect(screen.queryByText("errors.failedToLoadData")).not.toBeInTheDocument();
    expect(screen.queryByText("errors.noData")).not.toBeInTheDocument();
  });

  it("says the chart holds part of the data when the read was stopped short", () => {
    render(
      <ChartFrame
        {...baseProps}
        isLoading={false}
        error={undefined}
        truncation={{ shown: 100_000, total: 553_000 }}
      >
        <div>chart-body</div>
      </ChartFrame>,
    );
    expect(screen.getByText("chart-body")).toBeInTheDocument();
    expect(screen.getByText("charts.truncated")).toBeInTheDocument();
  });

  it("says a line is drawn at screen resolution and offers every point", async () => {
    const onToggle = vi.fn();
    render(
      <ChartFrame
        {...baseProps}
        isLoading={false}
        error={undefined}
        resolution={{ isReduced: true, isShowingAll: false, total: 175_000, onToggle }}
      >
        <div>chart-body</div>
      </ChartFrame>,
    );

    expect(screen.getByText("charts.reduced")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "charts.showAllPoints" }));
    expect(onToggle).toHaveBeenCalledOnce();
  });

  it("puts the cut read first when every point of it is shown", () => {
    render(
      <ChartFrame
        {...baseProps}
        isLoading={false}
        error={undefined}
        truncation={{ shown: 100_000, total: 553_000 }}
        resolution={{ isReduced: false, isShowingAll: true, total: 100_000, onToggle: vi.fn() }}
      >
        <div>chart-body</div>
      </ChartFrame>,
    );

    expect(screen.getByText("charts.truncated")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "charts.drawAtResolution" })).toBeInTheDocument();
  });

  it("adds no line for a chart drawing every row it read", () => {
    render(
      <ChartFrame
        {...baseProps}
        isLoading={false}
        error={undefined}
        resolution={{ isReduced: false, isShowingAll: false, total: 200, onToggle: vi.fn() }}
      >
        <div>chart-body</div>
      </ChartFrame>,
    );

    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("shows no truncation notice for a complete read", () => {
    render(
      <ChartFrame {...baseProps} isLoading={false} error={undefined}>
        <div>chart-body</div>
      </ChartFrame>,
    );
    expect(screen.queryByText("charts.truncated")).not.toBeInTheDocument();
  });

  it("hides the configLink in the error card when the visualization id is the preview placeholder", () => {
    render(
      <ChartFrame
        {...baseProps}
        visualization={createVisualization({ id: "preview" })}
        isLoading={false}
        error={new Error("boom")}
      >
        <div>chart-body</div>
      </ChartFrame>,
    );
    // Trans renders the config link as a span (not <a>) when no real id is
    // available, so there must be no link in the rendered output.
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });
});

describe("ChartConfigError", () => {
  it("renders a configuration-error card with the given message", () => {
    render(<ChartConfigError message="bad chart type" />);
    expect(screen.getByText("errors.configuration")).toBeInTheDocument();
    expect(screen.getByText("bad chart type")).toBeInTheDocument();
  });
});

describe("ChartFrame on a dashboard", () => {
  function filterOn(tableName: string, defaultValue: [number, number] | [number, ""]) {
    return createFilterWidget({
      config: { tableName, column: "value", operator: "between", defaultValue },
    });
  }

  it("says a filter was skipped when a filter widget on its table is invalid", () => {
    const table = baseProps.visualization.dataConfig.tableName;
    render(
      <DashboardFiltersProvider widgets={[filterOn(table, [0, ""])]}>
        <ChartFrame {...baseProps} isLoading={false} error={undefined}>
          <div>chart-body</div>
        </ChartFrame>
      </DashboardFiltersProvider>,
    );
    expect(screen.getByText("chart-body")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("widget.filtersSkipped");
  });

  it("shows the skipped line together with the truncation line", () => {
    const table = baseProps.visualization.dataConfig.tableName;
    render(
      <DashboardFiltersProvider widgets={[filterOn(table, [5, 1])]}>
        <ChartFrame
          {...baseProps}
          isLoading={false}
          error={undefined}
          truncation={{ shown: 100_000, total: 553_000 }}
        >
          <div>chart-body</div>
        </ChartFrame>
      </DashboardFiltersProvider>,
    );
    expect(screen.getByRole("status")).toHaveTextContent("widget.filtersSkipped");
    expect(screen.getByText("charts.truncated")).toBeInTheDocument();
  });

  it("ignores filter widgets on other tables and valid filters", () => {
    const table = baseProps.visualization.dataConfig.tableName;
    render(
      <DashboardFiltersProvider
        widgets={[filterOn("another_table", [0, ""]), filterOn(table, [0, 10])]}
      >
        <ChartFrame {...baseProps} isLoading={false} error={undefined}>
          <div>chart-body</div>
        </ChartFrame>
      </DashboardFiltersProvider>,
    );
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });
});

describe("ChartFrame with a filter of its own past a read's limits", () => {
  it("draws the chart and names the filter it leaves out", () => {
    const serials = Array.from(
      { length: DISTINCT_VALUES_MAX_LIMIT + 1 },
      (_, index) => `SN-${index}`,
    );
    const visualization = createVisualization({
      id: "viz-1",
      dataConfig: {
        ...baseProps.visualization.dataConfig,
        filters: [{ column: "device_id", operator: "in", value: serials }],
      },
    });
    render(
      <ChartFrame {...baseProps} visualization={visualization} isLoading={false} error={undefined}>
        <div>chart-body</div>
      </ChartFrame>,
    );
    expect(screen.getByText("chart-body")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("widget.filtersSkipped");
  });

  it.each([
    {
      state: "loading",
      isLoading: true,
      error: undefined,
      hasRows: false,
      says: "errors.loadingData",
    },
    {
      state: "failed",
      isLoading: false,
      error: new Error("boom"),
      hasRows: false,
      says: "errors.failedToLoadData",
    },
    { state: "empty", isLoading: false, error: undefined, hasRows: false, says: "errors.noData" },
  ])("names the filter it leaves out while $state", ({ isLoading, error, hasRows, says }) => {
    const serials = Array.from(
      { length: DISTINCT_VALUES_MAX_LIMIT + 1 },
      (_, index) => `SN-${index}`,
    );
    const visualization = createVisualization({
      id: "viz-1",
      dataConfig: {
        ...baseProps.visualization.dataConfig,
        filters: [{ column: "device_id", operator: "in", value: serials }],
      },
    });
    render(
      <ChartFrame
        {...baseProps}
        visualization={visualization}
        isLoading={isLoading}
        error={error}
        hasRows={hasRows}
      >
        <div>chart-body</div>
      </ChartFrame>,
    );
    expect(screen.getByText(says)).toBeInTheDocument();
    expect(screen.getByText("widget.filtersSkipped")).toBeInTheDocument();
  });
});
