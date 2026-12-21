import { act, renderWithForm, screen, userEvent } from "@/test/test-utils";
import type { ReactElement } from "react";
import type { UseFormReturn } from "react-hook-form";
import { describe, expect, it } from "vitest";

import type { ExperimentDataColumn } from "@repo/api/domains/experiment/data/experiment-data.schema";

import { lineChartType } from "../../charts/basic/line";
import { LineDataPanel } from "../../charts/basic/line/panels/data-panel";
import { ScatterDataPanel } from "../../charts/basic/scatter/panels/data-panel";
import type { ChartFormValues } from "../../charts/chart-config";
import { DataSourcesFieldArrayProvider } from "../context/data-sources-field-array-context";
import { YAxisShelf } from "./y-axis-shelf";

type RenderFn = (form: UseFormReturn<ChartFormValues>) => ReactElement;
type Opts = Parameters<typeof renderWithForm<ChartFormValues>>[1];

function renderShelf(render: RenderFn, options: Opts) {
  return renderWithForm<ChartFormValues>(
    (form) => (
      <DataSourcesFieldArrayProvider form={form}>{render(form)}</DataSourcesFieldArrayProvider>
    ),
    options,
  );
}

function defaults(overrides: Partial<ChartFormValues> = {}): ChartFormValues {
  return {
    name: "Untitled",
    description: "",
    chartFamily: lineChartType.family,
    chartType: lineChartType.type,
    config: lineChartType.defaultConfig(),
    dataConfig: {
      tableName: "readings",
      dataSources: [
        { tableName: "readings", columnName: "time", role: "x" },
        { tableName: "readings", columnName: "temp", role: "y" },
      ],
    },
    ...overrides,
  };
}

const columns: ExperimentDataColumn[] = [
  { name: "time", type_name: "TIMESTAMP", type_text: "TIMESTAMP" },
  { name: "temp", type_name: "DOUBLE", type_text: "DOUBLE" },
  { name: "humidity", type_name: "DOUBLE", type_text: "DOUBLE" },
  { name: "label", type_name: "STRING", type_text: "STRING" },
];

describe("YAxisShelf", () => {
  it.each(["Count", "Distinct count"])(
    "restores a text axis when %s returns to raw values",
    async (label) => {
      const user = userEvent.setup();
      const { form } = renderShelf((form) => <YAxisShelf form={form} columns={columns} />, {
        useFormProps: {
          defaultValues: defaults({
            config: { yAxisType: "category" },
            dataConfig: {
              tableName: "readings",
              dataSources: [
                { tableName: "readings", columnName: "time", role: "x" },
                { tableName: "readings", columnName: "label", role: "y" },
              ],
            },
          }),
        },
      });
      const aggregate = screen.getByRole("combobox", { name: "workspace.shelves.aggregate" });
      await user.click(aggregate);
      await user.click(await screen.findByRole("option", { name: label }));
      expect(form.getValues("config.yAxisType")).toBe("linear");
      await user.click(aggregate);
      await user.click(
        await screen.findByRole("option", { name: "workspace.shelves.aggregateNone" }),
      );
      expect(form.getValues("dataConfig.dataSources.1.columnName")).toBe("label");
      expect(form.getValues("config.yAxisType")).toBe("category");
    },
  );

  it("renders one series block per Y data source", () => {
    renderShelf((form) => <YAxisShelf form={form} columns={columns} />, {
      useFormProps: {
        defaultValues: defaults({
          dataConfig: {
            tableName: "readings",
            dataSources: [
              { tableName: "readings", columnName: "time", role: "x" },
              { tableName: "readings", columnName: "temp", role: "y" },
              { tableName: "readings", columnName: "humidity", role: "y" },
            ],
          },
        }),
      },
    });

    // Each Y series renders its own "Series N" header — assert the count
    // rather than singular existence.
    expect(screen.getAllByText("workspace.shelves.series")).toHaveLength(2);
    // Two Y series → two column selects.
    expect(screen.getAllByRole("combobox", { name: "workspace.shelves.column" })).toHaveLength(2);
  });

  it("hides the per-series remove button when there is only one Y series", () => {
    renderShelf((form) => <YAxisShelf form={form} columns={columns} />, {
      useFormProps: { defaultValues: defaults() },
    });

    expect(
      screen.queryByRole("button", { name: "workspace.shelves.removeSeries" }),
    ).not.toBeInTheDocument();
  });

  it("appends a new Y data source and seeds a default color when add-series is clicked", async () => {
    const user = userEvent.setup();
    const { form } = renderShelf((form) => <YAxisShelf form={form} columns={columns} />, {
      useFormProps: { defaultValues: defaults() },
    });

    await user.click(screen.getByRole("button", { name: /workspace\.shelves\.addSeries/ }));

    const after = form.getValues("dataConfig.dataSources");
    expect(after.filter((d) => d.role === "y")).toHaveLength(2);

    const colors = form.getValues("config.color");
    expect(Array.isArray(colors)).toBe(true);
    expect((colors as string[]).length).toBeGreaterThanOrEqual(2);
  });

  it("removes a Y series when the trash button is clicked (and only when >1 series)", async () => {
    const user = userEvent.setup();
    const { form } = renderShelf((form) => <YAxisShelf form={form} columns={columns} />, {
      useFormProps: {
        defaultValues: defaults({
          dataConfig: {
            tableName: "readings",
            dataSources: [
              { tableName: "readings", columnName: "time", role: "x" },
              { tableName: "readings", columnName: "temp", role: "y" },
              { tableName: "readings", columnName: "humidity", role: "y" },
            ],
          },
        }),
      },
    });

    const removeButtons = screen.getAllByRole("button", {
      name: "workspace.shelves.removeSeries",
    });
    expect(removeButtons).toHaveLength(2);

    await user.click(removeButtons[0]);

    const after = form.getValues("dataConfig.dataSources");
    expect(after.filter((d) => d.role === "y")).toHaveLength(1);
  });

  it("auto-picks `category` for the Y axis when the FIRST series picks a string column", async () => {
    const user = userEvent.setup();
    const { form } = renderShelf((form) => <YAxisShelf form={form} columns={columns} />, {
      useFormProps: {
        defaultValues: defaults({
          dataConfig: {
            tableName: "readings",
            dataSources: [
              { tableName: "readings", columnName: "time", role: "x" },
              { tableName: "", columnName: "", role: "y" },
            ],
          },
        }),
      },
    });

    await user.click(screen.getByRole("combobox", { name: "workspace.shelves.column" }));
    await user.click(await screen.findByText("label"));

    expect(form.getValues("config.yAxisType")).toBe("category");
    expect(form.getValues("config.yAxisTitle")).toBe("label");
  });

  it("does NOT change yAxisType when a NON-FIRST series picks a column (the axis belongs to series 0)", async () => {
    const user = userEvent.setup();
    const { form } = renderShelf((form) => <YAxisShelf form={form} columns={columns} />, {
      useFormProps: {
        defaultValues: defaults({
          dataConfig: {
            tableName: "readings",
            dataSources: [
              { tableName: "readings", columnName: "time", role: "x" },
              { tableName: "readings", columnName: "temp", role: "y" },
              { tableName: "", columnName: "", role: "y" },
            ],
          },
          config: { ...lineChartType.defaultConfig(), yAxisType: "linear" },
        }),
      },
    });

    const selects = screen.getAllByRole("combobox", { name: "workspace.shelves.column" });
    // Open the SECOND series's column picker.
    await user.click(selects[1]);
    await user.click(await screen.findByText("label"));

    // First series defines the axis; touching the second must leave it
    // alone even when the new column is a string.
    expect(form.getValues("config.yAxisType")).toBe("linear");
  });

  it("updates the alias whenever the column changes (even when the alias was non-empty)", async () => {
    const user = userEvent.setup();
    const { form } = renderShelf((form) => <YAxisShelf form={form} columns={columns} />, {
      useFormProps: {
        defaultValues: defaults({
          dataConfig: {
            tableName: "readings",
            dataSources: [
              { tableName: "readings", columnName: "time", role: "x" },
              {
                tableName: "readings",
                columnName: "temp",
                role: "y",
                alias: "Temperature",
              },
            ],
          },
        }),
      },
    });

    await user.click(screen.getByRole("combobox", { name: "workspace.shelves.column" }));
    await user.click(await screen.findByText("humidity"));

    // Before the fix, the alias survived the column change as a stale label.
    expect(form.getValues("dataConfig.dataSources.1.alias")).toBe("humidity");
  });

  it("disables the per-series color inputs when a Color dimension column is selected", () => {
    const { container } = renderShelf((form) => <YAxisShelf form={form} columns={columns} />, {
      useFormProps: {
        defaultValues: defaults({
          dataConfig: {
            tableName: "readings",
            dataSources: [
              { tableName: "readings", columnName: "time", role: "x" },
              { tableName: "readings", columnName: "temp", role: "y" },
              { tableName: "readings", columnName: "label", role: "color" },
            ],
          },
        }),
      },
    });

    // Color picker uses `<input type="color">` (no role) plus a hex
    // `<input type="text">`; both should be disabled when a Color column
    // is mapped. Query both via the type attribute.
    const colorPickers = container.querySelectorAll('input[type="color"]');
    expect(colorPickers.length).toBeGreaterThan(0);
    for (const el of colorPickers) {
      expect(el).toBeDisabled();
    }
  });

  it("hides per-series color inputs when showSeriesColor is false", () => {
    renderShelf((form) => <YAxisShelf form={form} columns={columns} showSeriesColor={false} />, {
      useFormProps: { defaultValues: defaults() },
    });

    expect(screen.queryByText("workspace.shelves.color")).not.toBeInTheDocument();
  });

  it("hides the add-series button once maxSeries is reached", () => {
    renderShelf((form) => <YAxisShelf form={form} columns={columns} maxSeries={1} />, {
      useFormProps: { defaultValues: defaults() },
    });

    expect(
      screen.queryByRole("button", { name: /workspace\.shelves\.addSeries/ }),
    ).not.toBeInTheDocument();
  });

  it("renders the secondary axis fields when a Y series targets the secondary axis", () => {
    renderShelf((form) => <YAxisShelf form={form} columns={columns} showCartesianControls />, {
      useFormProps: {
        defaultValues: defaults({
          dataConfig: {
            tableName: "readings",
            dataSources: [
              { tableName: "readings", columnName: "time", role: "x" },
              { tableName: "readings", columnName: "temp", role: "y" },
              {
                tableName: "readings",
                columnName: "humidity",
                role: "y",
                axis: "secondary",
              },
            ],
          },
        }),
      },
    });

    expect(screen.getByText("workspace.shelves.secondaryAxisTitle")).toBeInTheDocument();
    expect(screen.getByText("workspace.shelves.secondaryAxisType")).toBeInTheDocument();
  });

  it("writes the secondary axis title and type when the user edits them", async () => {
    const user = userEvent.setup();
    const { form } = renderShelf(
      (form) => <YAxisShelf form={form} columns={columns} showCartesianControls />,
      {
        useFormProps: {
          defaultValues: defaults({
            dataConfig: {
              tableName: "readings",
              dataSources: [
                { tableName: "readings", columnName: "time", role: "x" },
                { tableName: "readings", columnName: "temp", role: "y" },
                {
                  tableName: "readings",
                  columnName: "humidity",
                  role: "y",
                  axis: "secondary",
                },
              ],
            },
          }),
        },
      },
    );

    await user.type(
      screen.getByPlaceholderText("workspace.shelves.secondaryAxisTitlePlaceholder"),
      "Humidity",
    );
    await user.click(screen.getByRole("combobox", { name: "workspace.shelves.secondaryAxisType" }));
    await user.click(await screen.findByText("workspace.axisTypes.log"));

    expect(form.getValues("config.y2AxisTitle")).toBe("Humidity");
    expect(form.getValues("config.y2AxisType")).toBe("log");
  });

  it("reveals Axis 6 settings after assigning a series to it", async () => {
    const user = userEvent.setup();
    const values = defaults();
    values.dataConfig.dataSources.push({
      tableName: "readings",
      columnName: "humidity",
      role: "y",
    });
    const { form } = renderShelf(
      (form) => <YAxisShelf form={form} columns={columns} showCartesianControls />,
      { useFormProps: { defaultValues: values } },
    );
    const axisPicker = screen.getByRole("combobox", { name: "workspace.shelves.axisAssignment" });
    expect(axisPicker).toHaveTextContent("workspace.shelves.axis.primary");
    expect(screen.queryByLabelText("workspace.shelves.numberedAxisTitle")).not.toBeInTheDocument();

    await user.click(axisPicker);
    await user.click(await screen.findByRole("option", { name: "workspace.shelves.axis.y6" }));

    expect(axisPicker).toHaveTextContent("workspace.shelves.axis.y6");
    expect(form.getValues("dataConfig.dataSources.2.axis")).toBe("y6");
    const titles = screen.getAllByLabelText("workspace.shelves.numberedAxisTitle");
    expect(titles).toHaveLength(2);
    expect(screen.queryByText("workspace.shelves.secondaryAxisTitle")).not.toBeInTheDocument();
    await user.type(titles[1], "Humidity");
    await user.click(
      screen.getAllByRole("combobox", { name: "workspace.shelves.numberedAxisType" })[1],
    );
    await user.click(await screen.findByRole("option", { name: "workspace.axisTypes.log" }));
    expect(form.getValues("config.y6AxisTitle")).toBe("Humidity");
    expect(form.getValues("config.y6AxisType")).toBe("log");
  });

  it("omits the secondary axis fields when no Y series targets it (even with cartesian controls on)", () => {
    renderShelf((form) => <YAxisShelf form={form} columns={columns} showCartesianControls />, {
      useFormProps: { defaultValues: defaults() },
    });

    expect(screen.getByLabelText("workspace.shelves.yAxisTitle")).toBeVisible();
    expect(screen.getByRole("combobox", { name: "workspace.shelves.yAxisScale" })).toBeVisible();
    expect(screen.queryByText("workspace.shelves.numberedAxisTitle")).not.toBeInTheDocument();
    expect(screen.queryByText("workspace.shelves.secondaryAxisTitle")).not.toBeInTheDocument();
  });

  it("hides series overrides for horizontal bars and restores them when they turn vertical", () => {
    const values = defaults({ chartType: "bar", config: { orientation: "h", y3AxisType: "log" } });
    values.dataConfig.dataSources.push({
      tableName: "readings",
      columnName: "humidity",
      role: "y",
      axis: "y3",
    });
    const { form } = renderShelf(
      (form) => (
        <YAxisShelf form={form} columns={columns} showCartesianControls defaultTraceType="bar" />
      ),
      { useFormProps: { defaultValues: values } },
    );
    const axisPicker = { name: "workspace.shelves.axisAssignment" };
    const renderAs = { name: "workspace.shelves.renderAs" };
    expect(screen.queryByRole("combobox", axisPicker)).not.toBeInTheDocument();
    expect(screen.queryByRole("combobox", renderAs)).not.toBeInTheDocument();
    expect(screen.queryByLabelText("workspace.shelves.numberedAxisTitle")).not.toBeInTheDocument();

    act(() => form.setValue("config.orientation", "v"));
    expect(screen.getByRole("combobox", axisPicker)).toHaveTextContent("workspace.shelves.axis.y3");
    expect(screen.getByRole("combobox", renderAs)).toBeInTheDocument();
    expect(screen.getAllByLabelText("workspace.shelves.numberedAxisTitle")).toHaveLength(2);

    act(() => {
      form.setValue("dataConfig.dataSources.2.traceType", "line");
      form.setValue("config.orientation", "h");
    });
    expect(screen.getByRole("combobox", axisPicker)).toHaveTextContent("workspace.shelves.axis.y3");
    expect(screen.getByRole("combobox", renderAs)).toBeInTheDocument();
  });

  it("hides the y-axis-type select when hideAxisType is true", () => {
    renderShelf((form) => <YAxisShelf form={form} columns={columns} hideAxisType />, {
      useFormProps: { defaultValues: defaults() },
    });

    expect(screen.queryByText("workspace.shelves.axisType")).not.toBeInTheDocument();
    expect(screen.getByText("workspace.shelves.axisTitle")).toBeInTheDocument();
  });

  it("flags a Y series as silently-dropped when GROUP BY is active without its own aggregate", () => {
    renderShelf((form) => <YAxisShelf form={form} columns={columns} />, {
      useFormProps: {
        defaultValues: defaults({
          dataConfig: {
            tableName: "readings",
            dataSources: [
              { tableName: "readings", columnName: "time", role: "x" },
              { tableName: "readings", columnName: "temp", role: "y", aggregate: "avg" },
              { tableName: "readings", columnName: "humidity", role: "y" },
            ],
            aggregation: {
              groupBy: [{ column: "time", timeBucket: "day" }],
              functions: [{ column: "temp", function: "avg", alias: "temp_avg_s1" }],
            },
          },
        }),
      },
    });

    expect(screen.getByText("workspace.shelves.seriesSilentlyDropped")).toBeInTheDocument();
  });

  it("auto-aggregates a freshly-picked Y with AVG when X bucketing is already active", async () => {
    const user = userEvent.setup();
    const { form } = renderShelf((form) => <YAxisShelf form={form} columns={columns} />, {
      useFormProps: {
        defaultValues: defaults({
          dataConfig: {
            tableName: "readings",
            dataSources: [
              { tableName: "readings", columnName: "time", role: "x" },
              { tableName: "", columnName: "", role: "y" },
            ],
            aggregation: { groupBy: [{ column: "time", timeBucket: "day" }] },
          },
        }),
      },
    });

    await user.click(screen.getByRole("combobox", { name: "workspace.shelves.column" }));
    await user.click(await screen.findByText("temp"));

    expect(form.getValues("dataConfig.dataSources.1.aggregate")).toBe("avg");
  });

  it("writes the picked aggregate through to the data source via handleAggregateChange", async () => {
    const user = userEvent.setup();
    const { form } = renderShelf((form) => <YAxisShelf form={form} columns={columns} />, {
      useFormProps: { defaultValues: defaults() },
    });

    await user.click(screen.getByRole("combobox", { name: "workspace.shelves.aggregate" }));
    await user.click(await screen.findByText("Sum"));

    expect(form.getValues("dataConfig.dataSources.1.aggregate")).toBe("sum");
  });

  it("clears traceType/axis from the new ordinal-0 Y before removing the previous first series", async () => {
    const user = userEvent.setup();
    const { form } = renderShelf(
      (form) => <YAxisShelf form={form} columns={columns} showCartesianControls />,
      {
        useFormProps: {
          defaultValues: defaults({
            dataConfig: {
              tableName: "readings",
              dataSources: [
                { tableName: "readings", columnName: "time", role: "x" },
                { tableName: "readings", columnName: "temp", role: "y" },
                {
                  tableName: "readings",
                  columnName: "humidity",
                  role: "y",
                  traceType: "bar",
                  axis: "secondary",
                },
              ],
            },
          }),
        },
      },
    );

    const removeButtons = screen.getAllByRole("button", {
      name: "workspace.shelves.removeSeries",
    });
    await user.click(removeButtons[0]);

    const remaining = form.getValues("dataConfig.dataSources").filter((d) => d.role === "y");
    expect(remaining).toHaveLength(1);
    expect(remaining[0].columnName).toBe("humidity");
    expect(remaining[0].traceType).toBeUndefined();
    expect(remaining[0].axis).toBeUndefined();
  });

  it("seeds the next color from a non-array color value when add-series is clicked", async () => {
    const user = userEvent.setup();
    const { form } = renderShelf(
      // showSeriesColor=false so the inner `config.color.0` FormField doesn't
      // re-index a scalar color string into a single char.
      (form) => <YAxisShelf form={form} columns={columns} showSeriesColor={false} />,
      {
        useFormProps: {
          defaultValues: defaults({
            config: { ...lineChartType.defaultConfig(), color: "#abcdef" },
          }),
        },
      },
    );

    await user.click(screen.getByRole("button", { name: /workspace\.shelves\.addSeries/ }));
    const colors = form.getValues("config.color");
    expect(Array.isArray(colors)).toBe(true);
    expect(Array.isArray(colors) && colors[0]).toBe("#abcdef");
    expect(Array.isArray(colors) && colors.length).toBe(2);
  });

  it("does NOT flag the warning when the Y column is itself in groupBy (heatmap/contour case)", () => {
    renderShelf((form) => <YAxisShelf form={form} columns={columns} />, {
      useFormProps: {
        defaultValues: defaults({
          dataConfig: {
            tableName: "readings",
            dataSources: [
              { tableName: "readings", columnName: "time", role: "x" },
              { tableName: "readings", columnName: "label", role: "y" },
            ],
            aggregation: {
              groupBy: [{ column: "time", timeBucket: "day" }, { column: "label" }],
            },
          },
        }),
      },
    });

    expect(screen.queryByText("workspace.shelves.seriesSilentlyDropped")).not.toBeInTheDocument();
  });
});

describe("ordered Y calculations", () => {
  it("offers all five calculations and full order/Per columns on a bar chart, then clears them", async () => {
    const user = userEvent.setup();
    const { form } = renderShelf(
      (form) => <YAxisShelf form={form} columns={columns} chartType="bar" />,
      {
        useFormProps: { defaultValues: defaults() },
      },
    );
    const aggregate = screen.getByRole("combobox", { name: "workspace.shelves.aggregate" });
    await user.click(aggregate);
    for (const value of ["previous", "change_from_previous", "row_number", "latest", "earliest"]) {
      expect(
        screen.getByRole("option", { name: `workspace.shelves.windowFunctions.${value}` }),
      ).toBeInTheDocument();
    }
    await user.click(
      screen.getByRole("option", { name: "workspace.shelves.windowFunctions.previous" }),
    );
    await user.click(screen.getByRole("combobox", { name: "workspace.shelves.windowPer" }));
    await user.click(screen.getByRole("option", { name: "label" }));
    await user.click(screen.getByRole("combobox", { name: "workspace.shelves.windowOrderedBy" }));
    expect(screen.queryByRole("option", { name: "label" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("option", { name: "time" }));
    expect(form.getValues("dataConfig.aggregation.functions.0")).toMatchObject({
      function: "previous",
      orderColumn: "time",
      partitionColumn: "label",
    });
    await user.click(aggregate);
    await user.click(screen.getByRole("option", { name: "workspace.shelves.aggregateNone" }));
    expect(
      screen.queryByRole("combobox", { name: "workspace.shelves.windowOrderedBy" }),
    ).not.toBeInTheDocument();
    expect(form.getValues("dataConfig.dataSources.1.orderColumn")).toBe("");
    expect(form.getValues("dataConfig.dataSources.1.partitionColumn")).toBe("");
  });

  it.each(["row_number", "change_from_previous"] as const)(
    "uses a numeric axis for %s and restores dates for Previous value",
    async (fn) => {
      const user = userEvent.setup();
      const { form } = renderShelf(
        (form) => <YAxisShelf form={form} columns={columns} chartType="line" />,
        {
          useFormProps: {
            defaultValues: defaults({
              config: { yAxisType: "date" },
              dataConfig: {
                tableName: "readings",
                dataSources: [
                  { tableName: "readings", columnName: "temp", role: "x" },
                  { tableName: "readings", columnName: "time", role: "y" },
                ],
              },
            }),
          },
        },
      );
      const aggregate = screen.getByRole("combobox", { name: "workspace.shelves.aggregate" });
      await user.click(aggregate);
      await user.click(
        screen.getByRole("option", { name: `workspace.shelves.windowFunctions.${fn}` }),
      );
      expect(form.getValues("config.yAxisType")).toBe("linear");
      await user.click(aggregate);
      await user.click(
        screen.getByRole("option", { name: "workspace.shelves.windowFunctions.previous" }),
      );
      expect(form.getValues("config.yAxisType")).toBe("date");
    },
  );

  it.each([
    ["previous", true],
    ["change_from_previous", true],
    ["row_number", false],
    ["latest", false],
  ] as const)("shows the no-previous-value note for %s: %s", async (fn, shown) => {
    const user = userEvent.setup();
    renderShelf((form) => <YAxisShelf form={form} columns={columns} chartType="line" />, {
      useFormProps: {
        defaultValues: defaults({
          dataConfig: {
            tableName: "readings",
            dataSources: [
              { tableName: "readings", columnName: "time", role: "x" },
              { tableName: "readings", columnName: "temp", role: "y" },
            ],
          },
        }),
      },
    });
    await user.click(screen.getByRole("combobox", { name: "workspace.shelves.aggregate" }));
    await user.click(
      screen.getByRole("option", { name: `workspace.shelves.windowFunctions.${fn}` }),
    );
    expect(screen.getByText("workspace.shelves.windowFiltersFirst")).toBeInTheDocument();
    expect(screen.queryByText("workspace.shelves.windowFirstRowNoPrevious") !== null).toBe(shown);
  });

  it("disables row windows with a bucket and row aggregates with a row-window sibling", async () => {
    const user = userEvent.setup();
    const { unmount } = renderShelf((form) => <YAxisShelf form={form} columns={columns} />, {
      useFormProps: {
        defaultValues: defaults({
          dataConfig: {
            tableName: "readings",
            dataSources: [
              { tableName: "readings", columnName: "time", role: "x" },
              { tableName: "readings", columnName: "temp", role: "y" },
            ],
            aggregation: { groupBy: [{ column: "time", timeBucket: "hour" }] },
          },
        }),
      },
    });
    await user.click(screen.getByRole("combobox", { name: "workspace.shelves.aggregate" }));
    expect(screen.getByRole("option", { name: /windowFunctions.previous/ })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    expect(screen.getAllByText("workspace.shelves.rowWindowNeedsRawRows")).toHaveLength(3);
    for (const reason of screen.getAllByText("workspace.shelves.rowWindowNeedsRawRows")) {
      expect(reason).toBeVisible();
      expect(screen.getByRole("listbox")).toContainElement(reason);
    }
    unmount();
    renderShelf((form) => <YAxisShelf form={form} columns={columns} />, {
      useFormProps: {
        defaultValues: defaults({
          dataConfig: {
            tableName: "readings",
            dataSources: [
              { tableName: "readings", columnName: "time", role: "x" },
              {
                tableName: "readings",
                columnName: "temp",
                role: "y",
                aggregate: "previous",
                orderColumn: "time",
              },
              { tableName: "readings", columnName: "humidity", role: "y" },
            ],
          },
        }),
      },
    });
    await user.click(screen.getAllByRole("combobox", { name: "workspace.shelves.aggregate" })[1]);
    expect(screen.getByRole("option", { name: /^Average/ })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    expect(screen.getByRole("option", { name: "Cumulative sum" })).not.toHaveAttribute(
      "aria-disabled",
    );
  });

  it("shows X, colour and facet as read-only groups for latest", () => {
    renderShelf((form) => <YAxisShelf form={form} columns={columns} />, {
      useFormProps: {
        defaultValues: defaults({
          dataConfig: {
            tableName: "readings",
            dataSources: [
              { tableName: "readings", columnName: "time", role: "x" },
              {
                tableName: "readings",
                columnName: "temp",
                role: "y",
                aggregate: "latest",
                orderColumn: "time",
              },
              { tableName: "readings", columnName: "sensor", role: "color" },
              { tableName: "readings", columnName: "panel", role: "facet" },
            ],
            aggregation: { groupBy: [{ column: "time", timeBucket: "hour" }] },
          },
        }),
      },
    });
    expect(screen.getByText("time, sensor, panel")).toBeInTheDocument();
    expect(
      screen.queryByRole("combobox", { name: "workspace.shelves.windowPer" }),
    ).not.toBeInTheDocument();
  });
});

it("keeps a chosen log axis when switching between column-typed aggregates", async () => {
  const user = userEvent.setup();
  const { form } = renderShelf((form) => <YAxisShelf form={form} columns={columns} />, {
    useFormProps: {
      defaultValues: defaults({
        config: { yAxisType: "log" },
        dataConfig: {
          tableName: "readings",
          dataSources: [
            { tableName: "readings", columnName: "time", role: "x" },
            { tableName: "readings", columnName: "temp", role: "y", aggregate: "avg" },
          ],
        },
      }),
    },
  });
  await user.click(screen.getByRole("combobox", { name: "workspace.shelves.aggregate" }));
  await user.click(screen.getByRole("option", { name: "Max" }));
  expect(form.getValues("config.yAxisType")).toBe("log");
});

it.each([false, true])(
  "defaults calculation labels while preserving custom labels, custom=%s",
  async (custom) => {
    const user = userEvent.setup();
    const { form } = renderShelf((form) => <YAxisShelf form={form} columns={columns} />, {
      useFormProps: {
        defaultValues: defaults({
          config: { yAxisTitle: custom ? "My duration" : "time" },
          dataConfig: {
            tableName: "readings",
            dataSources: [
              { tableName: "readings", columnName: "temp", role: "x" },
              {
                tableName: "readings",
                columnName: "time",
                role: "y",
                alias: custom ? "My series" : "time",
              },
            ],
          },
        }),
      },
    });
    const aggregate = screen.getByRole("combobox", { name: "workspace.shelves.aggregate" });
    await user.click(aggregate);
    await user.click(
      screen.getByRole("option", {
        name: "workspace.shelves.windowFunctions.change_from_previous",
      }),
    );
    expect(form.getValues("config.yAxisTitle")).toBe(
      custom ? "My duration" : "workspace.shelves.temporalChangeSeriesName",
    );
    expect(form.getValues("dataConfig.dataSources.1.alias")).toBe(
      custom ? "My series" : "workspace.shelves.temporalChangeSeriesName",
    );
    await user.click(aggregate);
    await user.click(
      screen.getByRole("option", { name: "workspace.shelves.windowFunctions.row_number" }),
    );
    expect(form.getValues("config.yAxisTitle")).toBe(
      custom ? "My duration" : "workspace.shelves.rowNumberSeriesName",
    );
    expect(form.getValues("dataConfig.dataSources.1.alias")).toBe(
      custom ? "My series" : "workspace.shelves.rowNumberSeriesName",
    );
  },
);

it("keeps conflict explanations out of the selected label", async () => {
  const user = userEvent.setup();
  renderShelf((form) => <YAxisShelf form={form} columns={columns} />, {
    useFormProps: {
      defaultValues: defaults({
        dataConfig: {
          tableName: "readings",
          dataSources: [
            { tableName: "readings", columnName: "time", role: "x" },
            {
              tableName: "readings",
              columnName: "temp",
              role: "y",
              aggregate: "previous",
              orderColumn: "time",
            },
          ],
          aggregation: { groupBy: [{ column: "time", timeBucket: "hour" }] },
        },
      }),
    },
  });
  const aggregate = screen.getByRole("combobox", { name: "workspace.shelves.aggregate" });
  expect(aggregate).toHaveTextContent("workspace.shelves.windowFunctions.previous");
  expect(aggregate).not.toHaveTextContent("workspace.shelves.rowWindowNeedsRawRows");
  await user.click(aggregate);
  expect(
    screen.getByRole("option", { name: "workspace.shelves.windowFunctions.previous" }),
  ).toHaveAccessibleDescription("workspace.shelves.rowWindowNeedsRawRows");
});

it.each(["line", "scatter"] as const)(
  "selects a timed list in the %s panel and restores an ordinary series",
  async (chartType) => {
    const user = userEvent.setup();
    const pairedColumns: ExperimentDataColumn[] = [
      ...columns,
      { name: "burst", type_name: "ARRAY", type_text: "ARRAY<STRUCT<t: DOUBLE, v: DOUBLE>>" },
      { name: "plain", type_name: "ARRAY", type_text: "ARRAY<DOUBLE>" },
    ];
    const DataPanel = chartType === "line" ? LineDataPanel : ScatterDataPanel;
    const { form } = renderShelf((form) => <DataPanel form={form} columns={pairedColumns} />, {
      useFormProps: { defaultValues: defaults() },
    });
    const picker = screen.getAllByRole("combobox", { name: "workspace.shelves.column" }).at(-1);
    if (!picker) throw new Error("Missing Y picker");
    await user.click(picker);
    expect(screen.queryByRole("option", { name: /plain/ })).toBeNull();
    await user.click(screen.getByRole("option", { name: /burst/ }));
    expect(form.getValues("dataConfig.dataSources.1.timedList")).toBe(true);
    expect(screen.getByText("workspace.shelves.timedListHint")).toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: "workspace.shelves.aggregate" })).toBeNull();
    await user.click(picker);
    await user.click(screen.getByRole("option", { name: /humidity/ }));
    expect(form.getValues("dataConfig.dataSources.1.timedList")).toBeUndefined();
    expect(
      screen.getByRole("combobox", { name: "workspace.shelves.aggregate" }),
    ).toBeInTheDocument();
  },
);

describe("timed Y column choices", () => {
  const burst = (index: number) => ({
    name: `burst_${index}`,
    type_name: "ARRAY",
    type_text: "ARRAY<STRUCT<t: DOUBLE, v: DOUBLE>>",
  });

  it.each(["line", "scatter"] as const)(
    "keeps aggregation disabled for a blank %s series",
    (chartType) => {
      const DataPanel = chartType === "line" ? LineDataPanel : ScatterDataPanel;
      renderShelf((form) => <DataPanel form={form} columns={columns} />, {
        useFormProps: {
          defaultValues: defaults({
            chartType,
            dataConfig: lineChartType.defaultDataConfig("readings"),
          }),
        },
      });
      expect(screen.getByRole("combobox", { name: "workspace.shelves.aggregate" })).toBeDisabled();
    },
  );

  it.each(["line", "scatter"] as const)(
    "lets an incompatible %s window be cleared before choosing a timed list",
    async (chartType) => {
      const user = userEvent.setup();
      const values = defaults({ chartType });
      values.dataConfig.dataSources[1].columnName = "label";
      const { form } = renderShelf(
        (form) => <YAxisShelf form={form} columns={[columns[3], burst(0)]} chartType={chartType} />,
        { useFormProps: { defaultValues: values } },
      );
      const aggregate = screen.getByRole("combobox", { name: "workspace.shelves.aggregate" });
      await user.click(aggregate);
      await user.click(
        screen.getByRole("option", {
          name: "workspace.shelves.windowFunctions.change_from_previous",
        }),
      );
      expect(form.getValues("dataConfig.dataSources.1.columnName")).toBe("");
      expect(aggregate).toBeEnabled();
      await user.click(aggregate);
      expect(screen.getByRole("option", { name: "Count" })).toHaveAttribute(
        "aria-disabled",
        "true",
      );
      await user.click(screen.getByRole("option", { name: "workspace.shelves.aggregateNone" }));
      expect(aggregate).toBeDisabled();
      expect(form.getValues("dataConfig.aggregation")).toBeUndefined();
      await user.click(screen.getByRole("combobox", { name: "workspace.shelves.column" }));
      await user.click(screen.getByRole("option", { name: /burst_0/ }));
      expect(form.getValues("dataConfig.dataSources.1")).toMatchObject({
        columnName: "burst_0",
        timedList: true,
      });
    },
  );

  it.each(["previous", "cumsum", "sum"] as const)(
    "excludes timed columns when a sibling uses %s",
    async (aggregate) => {
      const user = userEvent.setup();
      const values = defaults();
      values.dataConfig.dataSources[1].aggregate = aggregate;
      values.dataConfig.dataSources.push({ role: "y", tableName: "readings", columnName: "" });
      renderShelf(
        (form) => <YAxisShelf form={form} columns={[...columns, burst(0)]} chartType="line" />,
        {
          useFormProps: { defaultValues: values },
        },
      );
      await user.click(screen.getAllByRole("combobox", { name: "workspace.shelves.column" })[1]);
      expect(screen.getByRole("option", { name: /humidity/ })).toBeInTheDocument();
      expect(screen.queryByRole("option", { name: /burst/ })).toBeNull();
    },
  );

  it("offers timed columns again after removing the last aggregate", async () => {
    const user = userEvent.setup();
    const values = defaults();
    values.dataConfig.dataSources.push({ role: "y", tableName: "readings", columnName: "" });
    const { form } = renderShelf(
      (form) => <YAxisShelf form={form} columns={[...columns, burst(0)]} chartType="line" />,
      { useFormProps: { defaultValues: values } },
    );
    await user.click(screen.getAllByRole("combobox", { name: "workspace.shelves.aggregate" })[0]);
    await user.click(screen.getByRole("option", { name: "Cumulative sum" }));
    expect(form.getValues("dataConfig.aggregation.functions.0.function")).toBe("cumsum");
    await user.click(screen.getAllByRole("button", { name: "workspace.shelves.removeSeries" })[0]);
    await user.click(screen.getByRole("combobox", { name: "workspace.shelves.column" }));
    expect(screen.getByRole("option", { name: /burst/ })).toBeInTheDocument();
    expect(form.getValues("dataConfig.aggregation")).toBeUndefined();
  });

  it("counts distinct timed columns across sibling series, allowing duplicates and replacement", async () => {
    const user = userEvent.setup();
    const paired = Array.from({ length: 21 }, (_, index) => burst(index));
    const values = defaults();
    values.dataConfig.dataSources = paired.slice(0, 20).map(({ name }) => ({
      role: "y",
      tableName: "readings",
      columnName: name,
      timedList: true,
    }));
    values.dataConfig.dataSources.push({ role: "y", tableName: "readings", columnName: "" });
    const { form } = renderShelf(
      (form) => (
        <YAxisShelf
          form={form}
          columns={[...columns, ...paired]}
          chartType="scatter"
          showSeriesColor={false}
        />
      ),
      {
        useFormProps: { defaultValues: values },
      },
    );
    const pickers = screen.getAllByRole("combobox", { name: "workspace.shelves.column" });
    await user.click(pickers[20]);
    expect(screen.getByRole("option", { name: /humidity/ })).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: /burst_20/ })).toBeNull();
    await user.click(screen.getByRole("option", { name: /burst_0/ }));
    expect(form.getValues("dataConfig.dataSources.20.timedList")).toBe(true);
    await user.click(pickers[1]);
    await user.click(screen.getByRole("option", { name: /burst_20/ }));
    expect(form.getValues("dataConfig.dataSources.1.columnName")).toBe("burst_20");
  });
});
