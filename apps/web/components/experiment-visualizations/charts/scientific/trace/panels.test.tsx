import { renderWithForm, screen, userEvent } from "@/test/test-utils";
import { describe, expect, it } from "vitest";

import type { ExperimentDataColumn } from "@repo/api/domains/experiment/data/experiment-data.schema";

import type { ChartFormValues } from "../../chart-config";
import { traceChartType } from "./chart-type";
import { TraceDataPanel } from "./panels";

const columns: ExperimentDataColumn[] = [
  { name: "signal", type_name: "ARRAY", type_text: "ARRAY<DOUBLE>" },
  { name: "elapsed", type_name: "ARRAY", type_text: "ARRAY<BIGINT>" },
  { name: "paired", type_name: "ARRAY", type_text: "ARRAY<STRUCT<T: BIGINT, V: DOUBLE>>" },
  { name: "mixed", type_name: "ARRAY", type_text: "ARRAY<VARIANT>" },
  { name: "device", type_name: "STRING", type_text: "STRING" },
];

function renderPanel(dataSources: ChartFormValues["dataConfig"]["dataSources"]) {
  return renderWithForm<ChartFormValues>(
    (form) => <TraceDataPanel form={form} columns={columns} />,
    {
      useFormProps: {
        defaultValues: {
          name: "Example trace",
          chartFamily: "scientific",
          chartType: "trace",
          config: traceChartType.defaultConfig(),
          dataConfig: { tableName: "readings", dataSources },
        },
      },
    },
  );
}

describe("TraceDataPanel", () => {
  it("lets a researcher select or clear Times when the saved chart omitted that role", async () => {
    const user = userEvent.setup();
    const valuesSource = { role: "values", tableName: "readings", columnName: "signal" } as const;
    const { form } = renderPanel([valuesSource]);
    const times = screen.getByRole("combobox", { name: "workspace.shelves.traceTimes" });

    expect(times).toHaveTextContent("workspace.shelves.traceSample");
    await user.click(times);
    expect(screen.queryByRole("option", { name: /paired/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("option", { name: /mixed/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("option", { name: /device/ })).not.toBeInTheDocument();
    await user.click(screen.getByRole("option", { name: /elapsed/ }));
    expect(form.getValues("dataConfig.dataSources")).toEqual([
      valuesSource,
      { role: "times", tableName: "readings", columnName: "elapsed", alias: "" },
    ]);

    await user.click(times);
    await user.click(screen.getByRole("option", { name: "workspace.shelves.traceSample" }));
    expect(form.getValues("dataConfig.dataSources.1.columnName")).toBe("");
  });

  it("offers a mixed variant array as Values and keeps Times available", async () => {
    const user = userEvent.setup();
    const { form } = renderPanel([{ role: "values", tableName: "readings", columnName: "" }]);

    await user.click(screen.getByRole("combobox", { name: "workspace.shelves.values" }));
    await user.click(screen.getByRole("option", { name: /mixed/ }));

    expect(form.getValues("dataConfig.dataSources.0.columnName")).toBe("mixed");
    expect(screen.getByRole("combobox", { name: "workspace.shelves.traceTimes" })).toBeEnabled();
  });

  it("clears and disables Times when a paired values column is selected", async () => {
    const user = userEvent.setup();
    const { form } = renderPanel([
      { role: "values", tableName: "readings", columnName: "signal" },
      { role: "times", tableName: "readings", columnName: "elapsed" },
    ]);

    await user.click(screen.getByRole("combobox", { name: "workspace.shelves.values" }));
    expect(screen.queryByRole("option", { name: /device/ })).not.toBeInTheDocument();
    await user.click(screen.getByRole("option", { name: /paired/ }));

    expect(screen.getByRole("combobox", { name: "workspace.shelves.traceTimes" })).toBeDisabled();
    expect(screen.getByText("workspace.shelves.traceEmbeddedTimes")).toBeInTheDocument();
    expect(form.getValues("dataConfig.dataSources.1.columnName")).toBe("");
  });
});
