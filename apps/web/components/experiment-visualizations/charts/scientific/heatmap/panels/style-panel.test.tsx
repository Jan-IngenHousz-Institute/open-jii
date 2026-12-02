import { renderWithForm, screen, userEvent } from "@/test/test-utils";
import { fireEvent } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import type { ExperimentDataColumn } from "@repo/api/domains/experiment/data/experiment-data.schema";

import { heatmapChartType } from "../";
import type { ChartFormValues } from "../../../chart-config";
import { HeatmapStylePanel } from "../panels/style-panel";

function defaults(overrides: Partial<ChartFormValues> = {}): ChartFormValues {
  return {
    name: "Untitled",
    description: "",
    chartFamily: heatmapChartType.family,
    chartType: heatmapChartType.type,
    config: heatmapChartType.defaultConfig(),
    dataConfig: heatmapChartType.defaultDataConfig(),
    ...overrides,
  };
}

const columns: ExperimentDataColumn[] = [
  { name: "temperature", type_name: "DOUBLE", type_text: "DOUBLE" },
];

function renderPanel(formDefaults?: ChartFormValues) {
  return renderWithForm<ChartFormValues>(
    (form) => <HeatmapStylePanel form={form} columns={columns} />,
    { useFormProps: { defaultValues: formDefaults ?? defaults() } },
  );
}

function expandSection(name: string) {
  fireEvent.click(screen.getByRole("button", { name }));
}

async function chooseColorMode(
  user: ReturnType<typeof userEvent.setup>,
  mode: "continuous" | "threshold" | "presence",
) {
  await user.click(screen.getByRole("combobox", { name: "workspace.style.heatmapColorMode" }));
  await user.click(
    screen.getByRole("option", { name: `workspace.style.heatmapColorModes.${mode}` }),
  );
}

describe("HeatmapStylePanel", () => {
  it("shows smoothing, color, and cell-text subsections", () => {
    renderPanel();
    expandSection("workspace.style.heatmapOptions");
    // Cell aggregate moved out of the Style panel to the Z shelf: it
    // drives the SQL pipeline now, not a chart-level config field.
    expect(screen.queryByText("workspace.style.heatmapCellAggregate")).not.toBeInTheDocument();
    expect(screen.getByText("workspace.style.heatmapZsmooth")).toBeInTheDocument();
    expect(screen.getByText("workspace.style.heatmapColor")).toBeInTheDocument();
    expect(screen.getByText("workspace.style.heatmapCellText")).toBeInTheDocument();
  });

  it("exposes colorscale, reverseScale, show-colorbar, and colorbar-title controls", () => {
    renderPanel();
    expandSection("workspace.style.heatmapOptions");
    expect(screen.getByText("workspace.shelves.colorScale")).toBeInTheDocument();
    expect(screen.getByText("workspace.shelves.reverseScale")).toBeInTheDocument();
    expect(screen.getByText("workspace.shelves.showColorbar")).toBeInTheDocument();
    expect(screen.getByText("workspace.shelves.colorAxisTitle")).toBeInTheDocument();
  });

  it("exposes the show-text checkbox and decimals slider", () => {
    renderPanel();
    expandSection("workspace.style.heatmapOptions");
    expect(screen.getByText("workspace.style.heatmapShowText")).toBeInTheDocument();
    expect(screen.getByText("workspace.style.heatmapTextDecimals")).toBeInTheDocument();
  });

  it("renders with an empty config", () => {
    renderPanel(defaults({ config: {} }));
    expandSection("workspace.style.heatmapOptions");
    expect(screen.getByText("workspace.style.heatmapZsmooth")).toBeInTheDocument();
    expect(screen.getByText("workspace.style.heatmapTextDecimals")).toBeInTheDocument();
    expect(screen.getByText("workspace.shelves.colorAxisTitle")).toBeInTheDocument();
  });

  it("renders when heatmapShowColorbar is explicitly false", () => {
    renderPanel(defaults({ config: { heatmapShowColorbar: false } }));
    expandSection("workspace.style.heatmapOptions");
    expect(screen.getByText("workspace.shelves.showColorbar")).toBeInTheDocument();
    expect(
      screen.getByRole("combobox", { name: "workspace.style.heatmapColorMode" }),
    ).toHaveTextContent("workspace.style.heatmapColorModes.continuous");
  });

  it("uses a zero cut point when the editor has no preview range and saves edits as numbers", async () => {
    const user = userEvent.setup();
    const { form } = renderPanel();
    expandSection("workspace.style.heatmapOptions");
    await chooseColorMode(user, "threshold");

    expect(form.getValues("config.heatmapColorMode")).toBe("threshold");
    expect(form.getValues("config.heatmapThresholds")).toEqual([0]);
    expect(screen.queryByText("workspace.style.heatmapZsmooth")).not.toBeInTheDocument();
    expect(screen.getByText("workspace.shelves.colorScale")).toBeInTheDocument();

    const first = screen.getByRole("spinbutton", { name: "workspace.style.heatmapCutPoint" });
    await user.clear(first);
    await user.type(first, "-2.5{Enter}");
    expect(form.getValues("config.heatmapThresholds")).toEqual([-2.5]);

    await user.click(screen.getByRole("button", { name: "workspace.style.heatmapAddCutPoint" }));
    await user.keyboard("8{Enter}");
    expect(form.getValues("config.heatmapThresholds")).toEqual([-2.5, 8]);

    await user.click(
      screen.getAllByRole("button", { name: "workspace.style.heatmapRemoveCutPoint" })[0],
    );
    expect(form.getValues("config.heatmapThresholds")).toEqual([8]);
    expect(
      screen.queryByRole("button", { name: "workspace.style.heatmapRemoveCutPoint" }),
    ).not.toBeInTheDocument();
  });

  it.each(["click", "keyboard"] as const)(
    "removes the cut point being edited by %s",
    async (method) => {
      const user = userEvent.setup();
      const { form } = renderPanel(
        defaults({ config: { heatmapColorMode: "threshold", heatmapThresholds: [5, 10] } }),
      );
      expandSection("workspace.style.heatmapOptions");

      const [input] = screen.getAllByRole("spinbutton", {
        name: "workspace.style.heatmapCutPoint",
      });
      const [remove] = screen.getAllByRole("button", {
        name: "workspace.style.heatmapRemoveCutPoint",
      });
      await user.clear(input);
      await user.type(input, "15");
      if (method === "click") {
        await user.click(remove);
      } else {
        await user.tab();
        expect(remove).toHaveFocus();
        await user.keyboard("{Enter}");
      }

      expect(form.getValues("config.heatmapThresholds")).toEqual([10]);
      expect(screen.getByRole("spinbutton")).toHaveValue(10);
    },
  );

  it("commits an edit when tabbing through Remove and out of the row", async () => {
    const user = userEvent.setup();
    const { form } = renderPanel(
      defaults({ config: { heatmapColorMode: "threshold", heatmapThresholds: [5, 10] } }),
    );
    expandSection("workspace.style.heatmapOptions");

    const [input] = screen.getAllByRole("spinbutton", { name: "workspace.style.heatmapCutPoint" });
    await user.clear(input);
    await user.type(input, "15");
    await user.tab();
    await user.tab();

    expect(form.getValues("config.heatmapThresholds")).toEqual([10, 15]);
  });

  it("keeps the previous cut points when a duplicate is entered", async () => {
    const user = userEvent.setup();
    const { form } = renderPanel(
      defaults({
        config: { heatmapColorMode: "threshold", heatmapThresholds: [5, 10] },
      }),
    );
    expandSection("workspace.style.heatmapOptions");

    const inputs = screen.getAllByRole("spinbutton", { name: "workspace.style.heatmapCutPoint" });
    await user.clear(inputs[0]);
    await user.type(inputs[0], "10{Enter}");
    expect(screen.getByRole("alert")).toHaveTextContent("workspace.style.heatmapCutPointDuplicate");
    expect(form.getValues("config.heatmapThresholds")).toEqual([5, 10]);
  });

  it("keeps the saved cut point when cleared and restores the input on Escape", async () => {
    const user = userEvent.setup();
    const { form } = renderPanel(
      defaults({ config: { heatmapColorMode: "threshold", heatmapThresholds: [5] } }),
    );
    expandSection("workspace.style.heatmapOptions");

    const input = screen.getByRole("spinbutton", { name: "workspace.style.heatmapCutPoint" });
    await user.clear(input);
    await user.keyboard("{Enter}");
    expect(screen.getByRole("alert")).toHaveTextContent("workspace.style.heatmapCutPointNumber");
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(form.getValues("config.heatmapThresholds")).toEqual([5]);

    await user.click(input);
    await user.keyboard("{Escape}");
    expect(input).toHaveValue(5);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("discards a new cut point when left empty or canceled with Escape", async () => {
    const user = userEvent.setup();
    const { form } = renderPanel(
      defaults({ config: { heatmapColorMode: "threshold", heatmapThresholds: [5] } }),
    );
    expandSection("workspace.style.heatmapOptions");

    await user.click(screen.getByRole("button", { name: "workspace.style.heatmapAddCutPoint" }));
    expect(screen.getAllByRole("spinbutton")).toHaveLength(2);
    await user.tab();
    expect(screen.getByRole("spinbutton")).toHaveValue(5);
    expect(form.getValues("config.heatmapThresholds")).toEqual([5]);

    await user.click(screen.getByRole("button", { name: "workspace.style.heatmapAddCutPoint" }));
    await user.keyboard("8{Escape}");
    expect(screen.getByRole("spinbutton")).toHaveValue(5);
    expect(form.getValues("config.heatmapThresholds")).toEqual([5]);
  });

  it("hides unused controls in Presence and restores the saved settings when switching back", async () => {
    const user = userEvent.setup();
    const { form } = renderPanel(
      defaults({
        config: { heatmapThresholds: [6], heatmapZsmooth: "best", heatmapColorscale: "Magma" },
      }),
    );
    expandSection("workspace.style.heatmapOptions");
    await chooseColorMode(user, "presence");

    expect(form.getValues("config.heatmapColorMode")).toBe("presence");
    expect(screen.queryByText("workspace.shelves.colorScale")).not.toBeInTheDocument();
    expect(screen.queryByText("workspace.shelves.reverseScale")).not.toBeInTheDocument();
    expect(screen.queryByText("workspace.style.heatmapZsmooth")).not.toBeInTheDocument();
    expect(screen.getByText("workspace.shelves.showColorbar")).toBeInTheDocument();

    await chooseColorMode(user, "threshold");
    expect(screen.getByRole("spinbutton", { name: "workspace.style.heatmapCutPoint" })).toHaveValue(
      6,
    );
    expect(screen.getByText("workspace.colorscales.magma")).toBeInTheDocument();

    await chooseColorMode(user, "continuous");
    expect(
      screen.getByRole("combobox", { name: "workspace.style.heatmapZsmooth" }),
    ).toHaveTextContent("workspace.style.heatmapZsmooths.best");
  });

  it("forwards slider commits to form.setValue", () => {
    const { form } = renderPanel();
    expandSection("workspace.style.heatmapOptions");
    screen.getAllByRole("slider").forEach((slider) => {
      fireEvent.keyDown(slider, { key: "ArrowRight" });
      fireEvent.keyUp(slider, { key: "ArrowRight" });
    });
    expect(typeof form.getValues("config").heatmapTextDecimals).toBe("number");
  });
});
