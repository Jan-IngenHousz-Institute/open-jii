import { useColumnMetadata } from "@/hooks/experiment/useColumnMetadata/useColumnMetadata";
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

  it("applies a numeric exclusion while warning about a typed nonnumeric token", async () => {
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
      <DashboardFiltersProvider widgets={[widget]}>
        <FilterWidgetView widget={widget} experimentId="exp-1" />
        <FilterStatus />
      </DashboardFiltersProvider>,
    );

    expect(screen.getByText("dataFilters.operatorNotIn")).toBeInTheDocument();
    const input = screen.getByPlaceholderText("dataFilters.placeholderCommaSeparated");
    await user.clear(input);
    await user.type(input, "2, bad");

    const warning = await screen.findByText("dataFilters.ignoredNonNumbers");
    expect(input).toHaveValue("2, bad");
    expect(input).not.toHaveAttribute("aria-invalid");
    expect(input).toHaveAttribute("aria-describedby", warning.parentElement?.id);
    expect(screen.getByText("1 applied, 0 skipped")).toBeInTheDocument();
  });

  it("clears the draft and its warning when resetting to the same exclusion values", async () => {
    mountColumns();
    const widget = createFilterWidget({
      config: { tableName: "raw_data", column: "value", operator: "not_in", defaultValue: [2] },
    });
    const user = userEvent.setup();
    render(
      <DashboardFiltersProvider widgets={[widget]}>
        <FilterWidgetView widget={widget} experimentId="exp-1" />
        <FilterStatus />
      </DashboardFiltersProvider>,
    );

    const input = screen.getByPlaceholderText("dataFilters.placeholderCommaSeparated");
    await user.type(input, ", bad");
    expect(await screen.findByText("dataFilters.ignoredNonNumbers")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /widget.filterReset/ }));

    expect(screen.getByRole("textbox")).toHaveValue("2");
    expect(screen.queryByText("dataFilters.ignoredNonNumbers")).not.toBeInTheDocument();
    expect(screen.getByText("1 applied, 0 skipped")).toBeInTheDocument();
  });

  it.each([{ value: ["1d"] }, { value: [2, "1d"] }])(
    "keeps the existing numeric in list $value without a warning",
    async ({ value }) => {
      mountColumns();
      renderSavedMixedFilter("in", value);

      expect(await screen.findByText("Column type: DOUBLE")).toBeInTheDocument();
      expect(screen.getByRole("textbox")).toHaveValue(value.join(", "));
      expect(screen.queryByText("dataFilters.ignoredNonNumbers")).not.toBeInTheDocument();
      expect(screen.getByText("1 applied, 0 skipped")).toBeInTheDocument();
    },
  );

  it("applies the saved list before metadata arrives and warns once it knows the column type", async () => {
    let releaseMetadata!: () => void;
    const metadata = new Promise<void>((resolve) => {
      releaseMetadata = resolve;
    });
    server.mount(contract.experiments.getExperimentTableColumns, {
      unblock: metadata,
      body: { columns: [{ name: "value", type_name: "DOUBLE", type_text: "DOUBLE" }] },
    });
    renderSavedMixedFilter();

    expect(screen.getByText("1 applied, 0 skipped")).toBeInTheDocument();
    expect(screen.queryByText("dataFilters.ignoredNonNumbers")).not.toBeInTheDocument();
    releaseMetadata();

    expect(await screen.findByText("dataFilters.ignoredNonNumbers")).toBeInTheDocument();
    expect(screen.getByText("1 applied, 0 skipped")).toBeInTheDocument();
    expect(screen.getByPlaceholderText("dataFilters.placeholderCommaSeparated")).toHaveValue(
      "2, bad",
    );
  });

  it("keeps applying a saved list if the column metadata request fails", async () => {
    const metadata = server.mount(contract.experiments.getExperimentTableColumns, { status: 400 });
    renderSavedMixedFilter();
    await waitFor(() => expect(metadata.called).toBe(true));

    expect(screen.getByText("1 applied, 0 skipped")).toBeInTheDocument();
    expect(screen.queryByText("dataFilters.ignoredNonNumbers")).not.toBeInTheDocument();
  });
});

function ColumnType() {
  const { columns } = useColumnMetadata("exp-1", "raw_data");
  const type = columns.find(({ name }) => name === "value")?.type_text;
  return type && <span>Column type: {type}</span>;
}

function renderSavedMixedFilter(
  operator: "in" | "not_in" = "not_in",
  defaultValue: (string | number)[] = [2, "bad"],
) {
  const widget = createFilterWidget({
    config: {
      tableName: "raw_data",
      column: "value",
      showTitle: true,
      operator,
      defaultValue,
    },
  });
  return render(
    <DashboardFiltersProvider widgets={[widget]}>
      <FilterWidgetView widget={widget} experimentId="exp-1" />
      <FilterStatus />
      <ColumnType />
    </DashboardFiltersProvider>,
  );
}
