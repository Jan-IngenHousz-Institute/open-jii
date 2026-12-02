import { server } from "@/test/msw/server";
import { act, renderWithForm, screen, userEvent } from "@/test/test-utils";
import { describe, expect, it } from "vitest";

import { contract } from "@repo/api/contract";
import type { ExperimentDataColumn } from "@repo/api/domains/experiment/data/experiment-data.schema";

import { lineChartType } from "../../charts/basic/line";
import { chartFormResolver } from "../../charts/chart-config";
import type { ChartFormValues } from "../../charts/chart-config";
import { FiltersShelf } from "./filters-shelf";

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
  { name: "site", type_name: "STRING", type_text: "STRING" },
  { name: "value", type_name: "DOUBLE", type_text: "DOUBLE" },
];

function mountDistinct() {
  server.mount(contract.experiments.getDistinctColumnValues, {
    body: { values: [], truncated: false },
  });
}

describe("FiltersShelf", () => {
  it.each([false, true])(
    "offers scalar filters and excludes trace arrays with flat=%s",
    async (flat) => {
      mountDistinct();
      const user = userEvent.setup();
      renderWithForm<ChartFormValues>(
        (form) => (
          <FiltersShelf
            form={form}
            columns={[
              ...columns,
              { name: "signal", type_name: "ARRAY", type_text: "ARRAY<DOUBLE>" },
            ]}
            experimentId="exp-1"
            tableName="readings"
            flat={flat}
          />
        ),
        {
          useFormProps: {
            defaultValues: defaults({
              chartType: "trace",
              chartFamily: "scientific",
              dataConfig: {
                tableName: "readings",
                dataSources: [{ role: "values", tableName: "readings", columnName: "signal" }],
              },
            }),
          },
        },
      );

      if (!flat)
        await user.click(screen.getByRole("button", { name: "workspace.shelves.filters" }));
      await user.click(screen.getByRole("button", { name: "dataFilters.addFilter" }));

      expect(screen.getByRole("option", { name: /site/ })).toBeInTheDocument();
      expect(screen.queryByRole("option", { name: /signal/ })).not.toBeInTheDocument();
    },
  );

  it.each([false, true])("shows and clears filter validation errors with flat=%s", async (flat) => {
    mountDistinct();
    const { form } = renderWithForm<ChartFormValues>(
      (form) => (
        <FiltersShelf
          form={form}
          columns={columns}
          experimentId="exp-1"
          tableName="readings"
          flat={flat}
        />
      ),
      {
        useFormProps: {
          resolver: chartFormResolver,
          defaultValues: defaults({
            dataConfig: {
              ...defaults().dataConfig,
              filters: [{ column: "value", operator: "between", value: [5] }],
            },
          }),
        },
      },
    );

    await act(async () => {
      expect(await form.trigger()).toBe(false);
    });
    expect(screen.getByRole("alert")).toHaveTextContent("workspace.validation.invalidFilters");

    await act(async () => {
      form.setValue("dataConfig.filters.0.value", [5, 10]);
      expect(await form.trigger()).toBe(true);
    });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("renders the section heading and starts collapsed", () => {
    mountDistinct();
    renderWithForm<ChartFormValues>(
      (form) => (
        <FiltersShelf form={form} columns={columns} experimentId="exp-1" tableName="readings" />
      ),
      { useFormProps: { defaultValues: defaults() } },
    );

    expect(screen.getByRole("heading", { name: "workspace.shelves.filters" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "dataFilters.addFilter" })).not.toBeInTheDocument();
  });

  it("expands to show the filter chip list (with add button) when toggled", async () => {
    mountDistinct();
    const user = userEvent.setup();
    renderWithForm<ChartFormValues>(
      (form) => (
        <FiltersShelf form={form} columns={columns} experimentId="exp-1" tableName="readings" />
      ),
      { useFormProps: { defaultValues: defaults() } },
    );

    await user.click(screen.getByRole("button", { name: /workspace\.shelves\.filters/ }));
    expect(
      await screen.findByRole("button", { name: "dataFilters.addFilter" }),
    ).toBeInTheDocument();
  });

  it("shows the filter count badge when filters exist", () => {
    mountDistinct();
    renderWithForm<ChartFormValues>(
      (form) => (
        <FiltersShelf form={form} columns={columns} experimentId="exp-1" tableName="readings" />
      ),
      {
        useFormProps: {
          defaultValues: defaults({
            dataConfig: {
              tableName: "readings",
              dataSources: [{ tableName: "readings", columnName: "temp", role: "y" }],
              filters: [
                { column: "site", operator: "equals", value: "alpha" },
                { column: "value", operator: "greater_than", value: 5 },
              ],
            },
          }),
        },
      },
    );

    // Header shows the active count.
    expect(screen.getByText("(2)")).toBeInTheDocument();
  });

  it("does not render the count badge when no filters are set", () => {
    mountDistinct();
    renderWithForm<ChartFormValues>(
      (form) => (
        <FiltersShelf form={form} columns={columns} experimentId="exp-1" tableName="readings" />
      ),
      { useFormProps: { defaultValues: defaults() } },
    );

    expect(screen.queryByText(/^\(\d+\)$/)).not.toBeInTheDocument();
  });

  it("leaves a chart with no filters untouched when it mounts", () => {
    mountDistinct();
    const { form } = renderWithForm<ChartFormValues>(
      (form) => (
        <FiltersShelf form={form} columns={columns} experimentId="exp-1" tableName="readings" />
      ),
      { useFormProps: { defaultValues: defaults() } },
    );

    expect(form.getValues("dataConfig.filters")).toBeUndefined();
  });

  it("collapses the filters back to undefined when the last filter is removed", async () => {
    mountDistinct();
    const user = userEvent.setup();
    const { form } = renderWithForm<ChartFormValues>(
      (form) => (
        <FiltersShelf form={form} columns={columns} experimentId="exp-1" tableName="readings" />
      ),
      {
        useFormProps: {
          defaultValues: defaults({
            dataConfig: {
              tableName: "readings",
              dataSources: [{ tableName: "readings", columnName: "temp", role: "y" }],
              filters: [{ column: "site", operator: "equals", value: "alpha" }],
            },
          }),
        },
      },
    );

    await user.click(screen.getByRole("button", { name: /workspace\.shelves\.filters/ }));
    await user.click(await screen.findByRole("button", { name: "dataFilters.removeFilterOn" }));

    expect(form.getValues("dataConfig.filters")).toBeUndefined();
  });

  it("keeps the remaining filters in form state when one of several is removed", async () => {
    mountDistinct();
    const user = userEvent.setup();
    const { form } = renderWithForm<ChartFormValues>(
      (form) => (
        <FiltersShelf form={form} columns={columns} experimentId="exp-1" tableName="readings" />
      ),
      {
        useFormProps: {
          defaultValues: defaults({
            dataConfig: {
              tableName: "readings",
              dataSources: [{ tableName: "readings", columnName: "temp", role: "y" }],
              filters: [
                { column: "site", operator: "equals", value: "alpha" },
                { column: "value", operator: "greater_than", value: 5 },
              ],
            },
          }),
        },
      },
    );

    await user.click(screen.getByRole("button", { name: /workspace\.shelves\.filters/ }));
    const removeButtons = await screen.findAllByRole("button", {
      name: "dataFilters.removeFilterOn",
    });
    await user.click(removeButtons[0]);

    const remaining = form.getValues("dataConfig.filters") ?? [];
    expect(remaining).toHaveLength(1);
    expect(remaining[0].column).toBe("value");
  });
});
