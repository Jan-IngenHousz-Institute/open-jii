import { createFilterWidget, createRichTextWidget } from "@/test/factories";
import { render, screen, act } from "@/test/test-utils";
import { renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it } from "vitest";

import type { ExperimentDashboardWidget } from "@repo/api/domains/experiment/dashboards/experiment-dashboards.schema";
import type { ExperimentDataFilter } from "@repo/api/domains/experiment/data/experiment-data.schema";
import {
  DISTINCT_VALUES_MAX_LIMIT,
  MAX_CHART_FILTERS,
  MAX_DASHBOARD_FILTERS,
  MAX_READ_FILTERS,
} from "@repo/api/domains/experiment/data/experiment-data.schema";

import {
  DashboardFiltersProvider,
  useDashboardFilterWidget,
  useDashboardFiltersForTable,
  useDashboardSkippedFiltersForTable,
  useReadFilters,
} from "./dashboard-filters-context";

function wrapWithWidgets(widgets: ExperimentDashboardWidget[]) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return <DashboardFiltersProvider widgets={widgets}>{children}</DashboardFiltersProvider>;
  };
}

describe("useDashboardFiltersForTable", () => {
  it("returns an empty array without a provider so standalone viz pages still work", () => {
    function Probe() {
      const filters = useDashboardFiltersForTable("raw_data");
      return <span data-testid="count">{filters.length}</span>;
    }
    render(<Probe />);
    expect(screen.getByTestId("count")).toHaveTextContent("0");
  });

  it("returns an empty array when no filter widgets target the table", () => {
    const widgets = [
      createFilterWidget({
        config: {
          tableName: "device",
          column: "device_id",
          operator: "equals",
          defaultValue: "D1",
        },
      }),
    ];
    function Probe() {
      const filters = useDashboardFiltersForTable("raw_data");
      return <span data-testid="count">{filters.length}</span>;
    }
    render(
      <DashboardFiltersProvider widgets={widgets}>
        <Probe />
      </DashboardFiltersProvider>,
    );
    expect(screen.getByTestId("count")).toHaveTextContent("0");
  });

  it("AND-merges each same-table filter widget's saved default", () => {
    const widgets = [
      createFilterWidget({
        config: {
          tableName: "raw_data",
          column: "device_id",
          operator: "equals",
          defaultValue: "D1",
        },
      }),
      createFilterWidget({
        config: {
          tableName: "raw_data",
          column: "temperature",
          operator: "greater_than",
          defaultValue: 20,
        },
      }),
      createFilterWidget({
        // Different table - must NOT bleed into raw_data.
        config: {
          tableName: "device",
          column: "lot",
          operator: "equals",
          defaultValue: "L42",
        },
      }),
    ];
    function Probe() {
      const filters = useDashboardFiltersForTable("raw_data");
      return (
        <ul>
          {filters.map((f, i) => (
            <li
              key={i}
              data-testid={`f-${i}`}
            >{`${f.column}|${f.operator}|${typeof f.value === "object" ? JSON.stringify(f.value) : String(f.value)}`}</li>
          ))}
        </ul>
      );
    }
    render(
      <DashboardFiltersProvider widgets={widgets}>
        <Probe />
      </DashboardFiltersProvider>,
    );
    expect(screen.getByTestId("f-0")).toHaveTextContent("device_id|equals|D1");
    expect(screen.getByTestId("f-1")).toHaveTextContent("temperature|greater_than|20");
  });

  it("drops widgets with incomplete config (no column / operator / value)", () => {
    const widgets = [
      createFilterWidget({ config: { tableName: "raw_data" } }),
      createFilterWidget({
        config: { tableName: "raw_data", column: "device_id", operator: "equals" },
      }),
      createFilterWidget({
        config: {
          tableName: "raw_data",
          column: "device_id",
          operator: "equals",
          defaultValue: "",
        },
      }),
    ];
    function Probe() {
      const filters = useDashboardFiltersForTable("raw_data");
      return <span data-testid="count">{filters.length}</span>;
    }
    render(
      <DashboardFiltersProvider widgets={widgets}>
        <Probe />
      </DashboardFiltersProvider>,
    );
    expect(screen.getByTestId("count")).toHaveTextContent("0");
  });
});

describe("useDashboardFilterWidget", () => {
  it("throws outside a provider (filter widgets cannot function without one)", () => {
    const originalError = console.error;
    console.error = () => {
      /* swallow React's error log */
    };
    try {
      expect(() => renderHook(() => useDashboardFilterWidget("a"))).toThrow(
        /must be used inside a DashboardFiltersProvider/,
      );
    } finally {
      console.error = originalError;
    }
  });

  it("returns the saved default when no override has been set", () => {
    const widget = createFilterWidget({
      config: {
        tableName: "raw_data",
        column: "device_id",
        operator: "equals",
        defaultValue: "D1",
      },
    });
    const { result } = renderHook(() => useDashboardFilterWidget(widget.id), {
      wrapper: wrapWithWidgets([widget]),
    });
    expect(result.current.value).toBe("D1");
    expect(result.current.isOverridden).toBe(false);
  });

  it("treats overrides as session state without mutating the widget config", () => {
    const widget = createFilterWidget({
      config: {
        tableName: "raw_data",
        column: "device_id",
        operator: "equals",
        defaultValue: "D1",
      },
    });
    const { result } = renderHook(() => useDashboardFilterWidget(widget.id), {
      wrapper: wrapWithWidgets([widget]),
    });

    act(() => {
      result.current.setValue("D9");
    });

    expect(result.current.value).toBe("D9");
    expect(result.current.isOverridden).toBe(true);
    expect(widget.config.defaultValue).toBe("D1");
  });

  it("reset() drops the override and the value falls back to the saved default", () => {
    const widget = createFilterWidget({
      config: {
        tableName: "raw_data",
        column: "device_id",
        operator: "equals",
        defaultValue: "D1",
      },
    });
    const { result } = renderHook(() => useDashboardFilterWidget(widget.id), {
      wrapper: wrapWithWidgets([widget]),
    });

    act(() => {
      result.current.setValue("D9");
    });
    expect(result.current.isOverridden).toBe(true);

    act(() => {
      result.current.reset();
    });
    expect(result.current.value).toBe("D1");
    expect(result.current.isOverridden).toBe(false);
  });

  it("overrides flow into the merged filter set for matching tables", () => {
    const widget = createFilterWidget({
      config: {
        tableName: "raw_data",
        column: "device_id",
        operator: "equals",
        defaultValue: "D1",
      },
    });
    const { result } = renderHook(
      () => ({
        widget: useDashboardFilterWidget(widget.id),
        merged: useDashboardFiltersForTable("raw_data"),
      }),
      { wrapper: wrapWithWidgets([widget]) },
    );

    expect(result.current.merged).toEqual([
      { column: "device_id", operator: "equals", value: "D1" },
    ]);

    act(() => {
      result.current.widget.setValue("D9");
    });

    expect(result.current.merged).toEqual([
      { column: "device_id", operator: "equals", value: "D9" },
    ]);
  });

  it("keeps the merged-filter identity stable when a non-filter widget churns", () => {
    const filterWidget = createFilterWidget({
      config: {
        tableName: "raw_data",
        column: "device_id",
        operator: "equals",
        defaultValue: "D1",
      },
    });
    const richText = createRichTextWidget({ config: { html: "<p>a</p>" } });

    function Harness({ widgets }: { widgets: ExperimentDashboardWidget[] }) {
      return (
        <DashboardFiltersProvider widgets={widgets}>
          <Probe />
        </DashboardFiltersProvider>
      );
    }
    const captured: ExperimentDataFilter[][] = [];
    function Probe() {
      captured.push(useDashboardFiltersForTable("raw_data"));
      return null;
    }

    const { rerender } = render(<Harness widgets={[filterWidget, richText]} />);
    // Simulate an editor keystroke: fresh array + fresh widget objects, only
    // the rich-text html changed.
    rerender(
      <Harness widgets={[{ ...filterWidget }, { ...richText, config: { html: "<p>ab</p>" } }]} />,
    );
    expect(captured.length).toBeGreaterThanOrEqual(2);
    expect(captured.at(-1)).toBe(captured[0]);

    // Control: a filter-widget change must still invalidate.
    rerender(
      <Harness
        widgets={[
          { ...filterWidget, config: { ...filterWidget.config, defaultValue: "D2" } },
          richText,
        ]}
      />,
    );
    expect(captured.at(-1)).not.toBe(captured[0]);
    expect(captured.at(-1)).toEqual([{ column: "device_id", operator: "equals", value: "D2" }]);
  });
});

describe("skipped filters", () => {
  function rangeWidget(defaultValue?: ExperimentDataFilter["value"]) {
    return createFilterWidget({
      config: {
        tableName: "raw_data",
        column: "signal",
        operator: "between",
        title: "Signal",
        defaultValue,
      },
    });
  }

  function renderRange(widget: ReturnType<typeof rangeWidget>) {
    return renderHook(
      () => ({
        widget: useDashboardFilterWidget(widget.id),
        filters: useDashboardFiltersForTable("raw_data"),
        skipped: useDashboardSkippedFiltersForTable("raw_data"),
      }),
      { wrapper: wrapWithWidgets([widget]) },
    );
  }

  it("reports a range with only a start as skipped instead of dropping it silently", () => {
    const widget = rangeWidget([0, 10]);
    const { result } = renderRange(widget);

    act(() => {
      result.current.widget.setValue([0, ""]);
    });

    expect(result.current.filters).toEqual([]);
    expect(result.current.skipped).toEqual([
      { widgetId: widget.id, label: "Signal", reason: "rangeMissingEnd" },
    ]);
    expect(result.current.widget.issue).toBe("rangeMissingEnd");
  });

  it("reports a reversed range as skipped", () => {
    const widget = rangeWidget([5, 1]);
    const { result } = renderRange(widget);

    expect(result.current.filters).toEqual([]);
    expect(result.current.skipped).toEqual([
      { widgetId: widget.id, label: "Signal", reason: "rangeReversed" },
    ]);
    expect(result.current.widget.issue).toBe("rangeReversed");
  });

  it("treats a range with both bounds cleared as no filter, not a skipped one", () => {
    const widget = rangeWidget([0, 10]);
    const { result } = renderRange(widget);

    act(() => {
      result.current.widget.setValue(["", ""]);
    });

    expect(result.current.filters).toEqual([]);
    expect(result.current.skipped).toEqual([]);
    expect(result.current.widget.issue).toBeUndefined();
  });

  it("reports a saved default with only an end the same way", () => {
    const widget = rangeWidget(["", 5]);
    const { result } = renderRange(widget);

    expect(result.current.skipped).toEqual([
      { widgetId: widget.id, label: "Signal", reason: "rangeMissingStart" },
    ]);
  });

  it("labels a skipped filter by its column when the widget has no title", () => {
    const widget = createFilterWidget({
      config: {
        tableName: "raw_data",
        column: "signal",
        operator: "between",
        defaultValue: [0, ""],
      },
    });
    const { result } = renderRange(widget);

    expect(result.current.skipped).toEqual([
      { widgetId: widget.id, label: "signal", reason: "rangeMissingEnd" },
    ]);
  });

  it("returns an empty list without a provider", () => {
    const { result } = renderHook(() => useDashboardSkippedFiltersForTable("raw_data"));
    expect(result.current).toEqual([]);
  });
});

describe("read limits", () => {
  const serials = (count: number) => Array.from({ length: count }, (_, index) => `SN-${index}`);

  function deviceWidget(defaultValue: string[], title = "Device") {
    return createFilterWidget({
      config: { tableName: "raw_data", column: "device_id", operator: "in", title, defaultValue },
    });
  }

  it("names a filter widget whose list is longer than a read takes", () => {
    const widget = deviceWidget(serials(DISTINCT_VALUES_MAX_LIMIT + 1));
    const { result } = renderHook(
      () => ({
        widget: useDashboardFilterWidget(widget.id),
        filters: useDashboardFiltersForTable("raw_data"),
        skipped: useDashboardSkippedFiltersForTable("raw_data"),
      }),
      { wrapper: wrapWithWidgets([widget]) },
    );

    expect(result.current.filters).toEqual([]);
    expect(result.current.skipped).toEqual([
      { widgetId: widget.id, label: "Device", reason: "tooManyValues" },
    ]);
    expect(result.current.widget.issue).toBe("tooManyValues");
  });

  it("applies a dashboard's share of filter widgets on a table and names the rest", () => {
    const widgets = Array.from({ length: MAX_DASHBOARD_FILTERS + 1 }, (_, index) =>
      deviceWidget([`SN-${index}`], `Device ${index}`),
    );
    const { result } = renderHook(
      () => ({
        filters: useDashboardFiltersForTable("raw_data"),
        skipped: useDashboardSkippedFiltersForTable("raw_data"),
      }),
      { wrapper: wrapWithWidgets(widgets) },
    );

    expect(result.current.filters).toHaveLength(MAX_DASHBOARD_FILTERS);
    expect(result.current.skipped).toEqual([
      {
        widgetId: widgets[MAX_DASHBOARD_FILTERS]?.id,
        label: `Device ${MAX_DASHBOARD_FILTERS}`,
        reason: "tooManyFilters",
      },
    ]);
  });

  it("leaves out and names a chart's own filter whose list is longer than a read takes", () => {
    const own: ExperimentDataFilter[] = [
      { column: "device_id", operator: "in", value: serials(DISTINCT_VALUES_MAX_LIMIT + 1) },
      { column: "signal", operator: "greater_than", value: 1 },
    ];
    const { result } = renderHook(() => useReadFilters("raw_data", own), {
      wrapper: wrapWithWidgets([deviceWidget(["SN-1"])]),
    });

    expect(result.current.filters).toEqual([
      { column: "signal", operator: "greater_than", value: 1 },
      { column: "device_id", operator: "in", value: ["SN-1"] },
    ]);
    expect(result.current.skipped).toEqual([{ label: "device_id", reason: "tooManyValues" }]);
  });

  it("keeps a chart's own filters to their share, so every dashboard filter and a zoom fit", () => {
    const own = Array.from(
      { length: MAX_READ_FILTERS },
      (_, index): ExperimentDataFilter => ({
        column: `column_${index}`,
        operator: "equals",
        value: index,
      }),
    );
    const widgets = Array.from({ length: MAX_DASHBOARD_FILTERS }, (_, index) =>
      deviceWidget([`SN-${index}`], `Device ${index}`),
    );
    const { result } = renderHook(() => useReadFilters("raw_data", own), {
      wrapper: wrapWithWidgets(widgets),
    });

    expect(result.current.filters).toHaveLength(MAX_READ_FILTERS - 1);
    expect(result.current.filters?.slice(0, MAX_CHART_FILTERS)).toEqual(
      own.slice(0, MAX_CHART_FILTERS),
    );
    expect(result.current.skipped).toHaveLength(MAX_READ_FILTERS - MAX_CHART_FILTERS);
    expect(result.current.skipped[0]).toEqual({
      label: `column_${MAX_CHART_FILTERS}`,
      reason: "tooManyFilters",
    });
  });

  it("passes a chart's own filters through as saved when nothing is left out", () => {
    const own: ExperimentDataFilter[] = [{ column: "signal", operator: "greater_than", value: 1 }];
    const { result } = renderHook(() => useReadFilters("raw_data", own));

    expect(result.current.filters).toBe(own);
    expect(result.current.skipped).toEqual([]);
  });
});
