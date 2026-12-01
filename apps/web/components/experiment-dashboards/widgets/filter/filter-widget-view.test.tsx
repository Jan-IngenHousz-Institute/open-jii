import { createFilterWidget } from "@/test/factories";
import { server } from "@/test/msw/server";
import { render, screen, userEvent, waitFor } from "@/test/test-utils";
import { describe, expect, it } from "vitest";

import { contract } from "@repo/api/contract";

import {
  DashboardFiltersProvider,
  useDashboardFiltersForTable,
  useDashboardSkippedFiltersForTable,
} from "../../dashboard-filters-context";
import { FilterWidgetView } from "./filter-widget-view";

function mountColumns() {
  server.mount(contract.experiments.getExperimentTableColumns, {
    body: {
      columns: [
        { name: "device_id", type_name: "STRING", type_text: "STRING" },
        { name: "value", type_name: "DOUBLE", type_text: "DOUBLE" },
      ],
    },
  });
  server.mount(contract.experiments.getDistinctColumnValues, {
    body: { values: ["d1", "d2"], truncated: false },
  });
}

function FilterStatus() {
  const applied = useDashboardFiltersForTable("raw_data");
  const skipped = useDashboardSkippedFiltersForTable("raw_data");
  return <output>{`${applied.length} applied, ${skipped.length} skipped`}</output>;
}

describe("FilterWidgetView", () => {
  it("shows the empty state when the widget is in its draft (unconfigured) state", () => {
    const widget = createFilterWidget({
      config: { showTitle: true, showDescription: true },
    });
    render(
      <DashboardFiltersProvider widgets={[widget]}>
        <FilterWidgetView widget={widget} experimentId="exp-1" />
      </DashboardFiltersProvider>,
    );
    expect(screen.getByText("widget.emptyFilter")).toBeInTheDocument();
  });

  it("renders the resolved column title and operator label when fully configured", async () => {
    mountColumns();
    const widget = createFilterWidget({
      config: {
        showTitle: true,
        showDescription: false,
        tableName: "raw_data",
        column: "value",
        operator: "greater_than",
        defaultValue: 5,
      },
    });

    render(
      <DashboardFiltersProvider widgets={[widget]}>
        <FilterWidgetView widget={widget} experimentId="exp-1" />
      </DashboardFiltersProvider>,
    );
    expect(await screen.findByRole("heading", { name: "value" })).toBeInTheDocument();
    // Numeric "greater_than" renders the raw symbol from the numeric op set.
    expect(screen.getByText(">")).toBeInTheDocument();
  });

  it("hides the title row when showTitle is off", () => {
    mountColumns();
    const widget = createFilterWidget({
      config: {
        showTitle: false,
        showDescription: false,
        tableName: "raw_data",
        column: "value",
        operator: "equals",
        defaultValue: 1,
      },
    });
    render(
      <DashboardFiltersProvider widgets={[widget]}>
        <FilterWidgetView widget={widget} experimentId="exp-1" />
      </DashboardFiltersProvider>,
    );
    expect(screen.queryByRole("heading", { name: "value" })).not.toBeInTheDocument();
  });

  it("surfaces the reset button only after the viewer overrides the saved value", async () => {
    mountColumns();
    const widget = createFilterWidget({
      config: {
        showTitle: true,
        showDescription: false,
        tableName: "raw_data",
        column: "value",
        operator: "equals",
        defaultValue: 5,
      },
    });
    const user = userEvent.setup();
    render(
      <DashboardFiltersProvider widgets={[widget]}>
        <FilterWidgetView widget={widget} experimentId="exp-1" />
      </DashboardFiltersProvider>,
    );

    expect(screen.queryByRole("button", { name: /widget.filterReset/ })).not.toBeInTheDocument();

    const input = await screen.findByRole("spinbutton");
    await user.clear(input);
    await user.type(input, "9");

    expect(screen.getByRole("button", { name: /widget.filterReset/ })).toBeInTheDocument();
  });

  function rangeWidget(defaultValue: [number, number] | [number, ""]) {
    return createFilterWidget({
      config: {
        showTitle: true,
        showDescription: false,
        tableName: "raw_data",
        column: "value",
        operator: "between",
        defaultValue,
      },
    });
  }

  it("says why when a range is left incomplete", async () => {
    mountColumns();
    const widget = rangeWidget([0, 10]);
    const user = userEvent.setup();
    render(
      <DashboardFiltersProvider widgets={[widget]}>
        <FilterWidgetView widget={widget} experimentId="exp-1" />
      </DashboardFiltersProvider>,
    );

    const to = await screen.findByPlaceholderText("dataFilters.rangeTo");
    await user.clear(to);

    const reason = screen.getByRole("alert");
    expect(reason).toHaveTextContent("widget.filterRangeMissingEnd");
    for (const box of [screen.getByPlaceholderText("dataFilters.rangeFrom"), to]) {
      expect(box).toHaveAttribute("aria-invalid", "true");
      expect(box).toHaveAttribute("aria-describedby", reason.id);
    }
  });

  it("shows no reason for a complete range", async () => {
    mountColumns();
    const widget = rangeWidget([0, 10]);
    render(
      <DashboardFiltersProvider widgets={[widget]}>
        <FilterWidgetView widget={widget} experimentId="exp-1" />
      </DashboardFiltersProvider>,
    );

    const to = await screen.findByPlaceholderText("dataFilters.rangeTo");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    for (const box of [screen.getByPlaceholderText("dataFilters.rangeFrom"), to]) {
      expect(box).not.toHaveAttribute("aria-invalid");
    }
  });

  it("skips a numeric exclusion and marks the input invalid when a token is not a number", async () => {
    mountColumns();
    const widget = createFilterWidget({
      config: {
        tableName: "raw_data",
        column: "value",
        operator: "not_in",
        defaultValue: [2],
      },
    });

    const user = userEvent.setup();
    render(
      <DashboardFiltersProvider widgets={[widget]} experimentId="exp-1">
        <FilterWidgetView widget={widget} experimentId="exp-1" />
        <FilterStatus />
      </DashboardFiltersProvider>,
    );

    expect(screen.getByText("dataFilters.operatorNotIn")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("1 applied, 0 skipped");
    const input = await screen.findByPlaceholderText("dataFilters.placeholderCommaSeparated");
    await user.clear(input);
    await user.type(input, "2, bad");

    const reason = await screen.findByRole("alert");
    expect(reason).toHaveTextContent("widget.filterInvalidValue");
    expect(input).toHaveValue("2, bad");
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(input).toHaveAttribute("aria-describedby", reason.id);
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent("0 applied, 1 skipped"),
    );

    await user.clear(input);
    await user.type(input, "2, 4");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("1 applied, 0 skipped");
  });

  it("skips a malformed numeric exclusion loaded from a saved widget", async () => {
    mountColumns();
    const widget = createFilterWidget({
      config: {
        tableName: "raw_data",
        column: "value",
        operator: "not_in",
        defaultValue: [2, "bad"],
      },
    });
    render(
      <DashboardFiltersProvider widgets={[widget]} experimentId="exp-1">
        <FilterWidgetView widget={widget} experimentId="exp-1" />
        <FilterStatus />
      </DashboardFiltersProvider>,
    );

    expect(screen.getByRole("status")).toHaveTextContent("0 applied, 0 skipped");
    expect(await screen.findByRole("alert")).toHaveTextContent("widget.filterInvalidValue");
    expect(screen.getByRole("status")).toHaveTextContent("0 applied, 1 skipped");
    const input = screen.getByPlaceholderText("dataFilters.placeholderCommaSeparated");
    expect(input).toHaveValue("2, bad");
    expect(input).toHaveAttribute("aria-invalid", "true");
  });
});
