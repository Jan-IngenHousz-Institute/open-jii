import { createExperimentTable, createVisualization } from "@/test/factories";
import { server } from "@/test/msw/server";
import { renderWithForm, screen, userEvent, waitFor } from "@/test/test-utils";
import { describe, expect, it } from "vitest";

import { contract } from "@repo/api/contract";

import { ScatterRenderer } from "../../charts/basic/scatter/renderer";
import type { ChartFormValues } from "../../charts/chart-config";
import { ChartAxisPreviewProvider } from "../context/chart-axis-preview-context";
import { ReferenceLinesSection } from "./reference-lines-section";

describe("reference line availability in a chart preview", () => {
  it.each([
    { x: ["1", "2", "3"], disabled: false },
    { x: ["one", "two", "three"], disabled: true },
  ])("uses the displayed type for a string column containing $x", async ({ x, disabled }) => {
    const user = userEvent.setup();
    const columns = [
      { name: "sample", type_name: "STRING", type_text: "STRING" },
      { name: "reading", type_name: "DOUBLE", type_text: "DOUBLE" },
    ];
    server.mount(contract.experiments.getExperimentTableColumns, { body: { columns } });
    server.mount(contract.experiments.getExperimentTables, {
      body: [createExperimentTable({ identifier: "readings" })],
    });

    const dataConfig: ChartFormValues["dataConfig"] = {
      tableName: "readings",
      dataSources: [
        { tableName: "readings", columnName: "sample", role: "x" },
        { tableName: "readings", columnName: "reading", role: "y" },
      ],
    };
    const config: ChartFormValues["config"] = {
      xAxisType: "linear",
      yAxisType: "linear",
      referenceLines: [{ axis: "y", value: 2 }],
    };
    const visualization = createVisualization({
      chartType: "scatter",
      chartFamily: "basic",
      dataConfig,
      config: { ...config },
    });
    const rows = x.map((sample, index) => ({ sample, reading: index + 1 }));
    const { container } = renderWithForm<ChartFormValues>(
      (form) => (
        <ChartAxisPreviewProvider>
          <ScatterRenderer visualization={visualization} experimentId="exp-1" data={rows} />
          <ReferenceLinesSection form={form} columns={columns} flat />
        </ChartAxisPreviewProvider>
      ),
      {
        useFormProps: {
          defaultValues: {
            name: "Reference chart",
            chartType: "scatter",
            chartFamily: "basic",
            dataConfig,
            config,
          },
        },
      },
    );

    await waitFor(() =>
      expect(container.querySelector(".scatterlayer .point")).toBeInTheDocument(),
    );

    await user.click(screen.getByRole("combobox", { name: "workspace.style.referenceLineAxis" }));
    const option = screen.getByRole("option", { name: "workspace.style.referenceLineSloped" });
    await waitFor(() =>
      expect(option.getAttribute("aria-disabled")).toBe(disabled ? "true" : null),
    );
    expect(
      screen.queryByText("workspace.style.referenceLineSlopedRequiresNumericAxes"),
    ).not.toBeInTheDocument();

    if (!disabled) {
      await user.click(option);
      expect(
        screen.getByRole("spinbutton", { name: "workspace.style.referenceLineSlope" }),
      ).toHaveValue(1);
    }
  });
});
