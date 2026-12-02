import { createFilterWidget } from "@/test/factories";
import { server } from "@/test/msw/server";
import { renderWithForm, screen, userEvent } from "@/test/test-utils";
import { describe, expect, it } from "vitest";

import { contract } from "@repo/api/contract";
import { DISTINCT_VALUES_MAX_LIMIT } from "@repo/api/domains/experiment/data/experiment-data.schema";

import { DashboardFiltersProvider } from "../../dashboard-filters-context";
import type { DashboardFormValues } from "../../dashboard-form-shell";
import { FilterWidgetEditor } from "./filter-widget-editor";

function mountColumns() {
  server.mount(contract.experiments.getExperimentTableColumns, {
    body: {
      columns: [{ name: "value", type_name: "DOUBLE", type_text: "DOUBLE" }],
    },
  });
}

function renderEditor(widget: ReturnType<typeof createFilterWidget>) {
  let current: DashboardFormValues = {
    name: "Dashboard",
    description: "",
    layout: { columns: 12, rowHeight: 80, gap: 16 },
    widgets: [widget],
  };
  renderWithForm<DashboardFormValues>(
    (form) => {
      current = form.watch();
      // The editor canvas wraps every widget in this provider, fed from the form.
      return (
        <DashboardFiltersProvider widgets={current.widgets}>
          <FilterWidgetEditor widget={widget} experimentId="exp-1" widgetIndex={0} />
        </DashboardFiltersProvider>
      );
    },
    { useFormProps: { defaultValues: current } },
  );
  return {
    defaultValue: () => {
      const w = current.widgets[0];
      return w.type === "filter" ? w.config.defaultValue : undefined;
    },
  };
}

describe("FilterWidgetEditor", () => {
  it("renders the editor's configure hint when the widget is in its draft state", () => {
    const widget = createFilterWidget({
      config: { showTitle: true, showDescription: true },
    });
    renderEditor(widget);
    expect(screen.getByText("editor.filterConfig.configureLabel")).toBeInTheDocument();
  });

  it("renders the default value input once the widget is fully configured", async () => {
    mountColumns();
    const widget = createFilterWidget({
      config: {
        showTitle: true,
        showDescription: true,
        tableName: "raw_data",
        column: "value",
        operator: "equals",
        defaultValue: 5,
      },
    });
    renderEditor(widget);
    expect(await screen.findByRole("spinbutton")).toHaveValue(5);
    expect(screen.getByText("editor.filterConfig.defaultValueHint")).toBeInTheDocument();
  });

  it("writes edits through to the form's widget.config.defaultValue", async () => {
    mountColumns();
    const widget = createFilterWidget({
      config: {
        showTitle: true,
        showDescription: true,
        tableName: "raw_data",
        column: "value",
        operator: "equals",
        defaultValue: 1,
      },
    });
    const handle = renderEditor(widget);
    const user = userEvent.setup();

    const input = await screen.findByRole("spinbutton");
    // Numeric input is controlled by `widget.config.defaultValue`, which is the
    // (frozen) prop; appending one digit is enough to verify the form sink.
    await user.type(input, "9");

    expect(handle.defaultValue()).toBe(19);
  });

  it("renders the title and operator label once configured", () => {
    mountColumns();
    const widget = createFilterWidget({
      config: {
        showTitle: true,
        showDescription: true,
        tableName: "raw_data",
        column: "value",
        operator: "greater_than",
        title: "Value filter",
      },
    });
    renderEditor(widget);
    expect(screen.getByText("Value filter")).toBeInTheDocument();
    expect(screen.getByText(">")).toBeInTheDocument();
  });

  function rangeWidget(defaultValue: [number, number] | ["", number]) {
    return createFilterWidget({
      config: {
        showTitle: true,
        showDescription: true,
        tableName: "raw_data",
        column: "value",
        operator: "between",
        defaultValue,
      },
    });
  }

  it("marks both boxes and says why when the default range is incomplete", async () => {
    mountColumns();
    renderEditor(rangeWidget(["", 10]));

    const from = await screen.findByPlaceholderText("dataFilters.rangeFrom");
    const reason = screen.getByRole("alert");
    expect(reason).toHaveTextContent("widget.filterRangeMissingStart");
    for (const box of [from, screen.getByPlaceholderText("dataFilters.rangeTo")]) {
      expect(box).toHaveAttribute("aria-invalid", "true");
      expect(box).toHaveAttribute("aria-describedby", reason.id);
    }
  });

  it("marks a reversed default range the same way as the dashboard view", async () => {
    mountColumns();
    renderEditor(rangeWidget([5, 1]));

    await screen.findByPlaceholderText("dataFilters.rangeFrom");
    expect(screen.getByRole("alert")).toHaveTextContent("widget.filterRangeReversed");
  });

  it("shows no reason for a complete default range", async () => {
    mountColumns();
    renderEditor(rangeWidget([0, 10]));

    const from = await screen.findByPlaceholderText("dataFilters.rangeFrom");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(from).not.toHaveAttribute("aria-invalid");
  });

  it("says a default list is longer than a read takes", async () => {
    mountColumns();
    const values = Array.from({ length: DISTINCT_VALUES_MAX_LIMIT + 1 }, (_, index) => index);
    renderEditor(
      createFilterWidget({
        config: {
          showTitle: true,
          showDescription: true,
          tableName: "raw_data",
          column: "value",
          operator: "in",
          defaultValue: values,
        },
      }),
    );

    await screen.findByPlaceholderText("dataFilters.placeholderCommaSeparated");
    expect(screen.getByRole("alert")).toHaveTextContent("widget.filterTooManyValues");
  });
});
