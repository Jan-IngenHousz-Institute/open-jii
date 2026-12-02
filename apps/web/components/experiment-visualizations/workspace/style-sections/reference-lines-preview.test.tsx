import { createExperimentTable, createVisualization } from "@/test/factories";
import { server } from "@/test/msw/server";
import { act, renderWithForm, screen, userEvent, waitFor } from "@/test/test-utils";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { contract } from "@repo/api/contract";
import type { CartesianChartProps } from "@repo/ui/components/charts/cartesian-chart";

import { ScatterRenderer } from "../../charts/basic/scatter/renderer";
import type { ChartFormValues } from "../../charts/chart-config";
import { ChartAxisPreviewProvider } from "../context/chart-axis-preview-context";
import { ReferenceLinesSection } from "./reference-lines-section";

const { cartesianChart } = vi.hoisted(() => ({
  cartesianChart: vi.fn((_props: CartesianChartProps) => null),
}));
vi.mock("@/components/charts/cartesian-chart", () => ({ CartesianChart: cartesianChart }));

const axisCases = [
  { x: ["1", "2", "3"], traceX: [1, 2, 3], displayedType: "linear", disabled: false },
  {
    x: ["one", "two", "three"],
    traceX: ["one", "two", "three"],
    displayedType: "category",
    disabled: true,
  },
] as const;

describe("reference line availability in a chart preview", () => {
  beforeEach(() => {
    cartesianChart.mockClear();
  });

  it.each(axisCases)("uses the displayed $displayedType axis type", async (fixture) => {
    const { x, traceX, displayedType, disabled } = fixture;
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
    renderWithForm<ChartFormValues>(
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

    const publishAxisTypes = await waitFor(() => {
      const props = cartesianChart.mock.calls.at(-1)?.[0];
      expect(props?.data[0]?.x).toEqual(traceX);
      if (!props?.onPrimaryAxisTypes)
        throw new Error("The preview has not subscribed to axis types.");
      return props.onPrimaryAxisTypes;
    });
    act(() => publishAxisTypes({ x: displayedType, y: "linear" }));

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
