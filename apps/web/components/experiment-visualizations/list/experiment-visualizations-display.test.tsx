import { createExperimentDataTable, createVisualization } from "@/test/factories";
import { server } from "@/test/msw/server";
import { render, screen, userEvent, waitFor } from "@/test/test-utils";
import { beforeEach, describe, it, expect } from "vitest";

import { contract } from "@repo/api/contract";

import ExperimentVisualizationsDisplay from "./experiment-visualizations-display";

describe("ExperimentVisualizationsDisplay", () => {
  beforeEach(() => {
    // The auto-selected viz mounts the real chart renderer, which fetches
    // via useChartData; provide an empty default so MSW stops warning.
    server.mount(contract.experiments.queryExperimentData, {
      body: [createExperimentDataTable()],
    });
  });

  it("shows loading skeleton when isLoading prop is true", () => {
    render(
      <ExperimentVisualizationsDisplay experimentId="exp-1" visualizations={[]} isLoading={true} />,
    );

    expect(screen.getByText("ui.title")).toBeInTheDocument();
    expect(screen.getByText("ui.messages.loading")).toBeInTheDocument();
    expect(screen.queryByText("selector.noVisualizations")).not.toBeInTheDocument();
    expect(document.querySelector(".animate-pulse")).toBeInTheDocument();
  });

  it("shows empty message when no visualizations exist", () => {
    render(
      <ExperimentVisualizationsDisplay
        experimentId="exp-1"
        visualizations={[]}
        isLoading={false}
      />,
    );

    expect(screen.getByText("selector.noVisualizations")).toBeInTheDocument();
    expect(
      screen
        .getByRole("button", { name: "selector.createVisualization" })
        .querySelector(".lucide-plus"),
    ).toBeInTheDocument();
  });

  it("auto-selects the first visualization so its name appears in the selector trigger", () => {
    const viz1 = createVisualization({ name: "Line Chart" });
    const viz2 = createVisualization({ name: "Scatter Plot", chartType: "scatter" });

    render(
      <ExperimentVisualizationsDisplay
        experimentId="exp-1"
        visualizations={[{ ...viz1, preview: viz1 }, viz2]}
        isLoading={false}
      />,
    );

    expect(screen.getByRole("combobox")).toHaveTextContent("Line Chart");
  });

  it("swaps the selected visualization when the user picks a different option", async () => {
    const user = userEvent.setup();
    const viz1 = createVisualization({ name: "Line Chart" });
    const viz2 = createVisualization({ name: "Scatter Plot", chartType: "scatter" });

    render(
      <ExperimentVisualizationsDisplay
        experimentId="exp-1"
        visualizations={[{ ...viz1, preview: viz1 }, viz2]}
        isLoading={false}
      />,
    );

    const detail = server.mount(contract.experiments.getExperimentVisualization, { body: viz2 });
    await user.click(screen.getByRole("combobox"));
    await user.click(screen.getByRole("option", { name: /Scatter Plot/ }));

    expect(screen.getByRole("combobox")).toHaveTextContent("Scatter Plot");
    await waitFor(() => expect(detail.params.visualizationId).toBe(viz2.id));
    expect(detail.callCount).toBe(1);
  });
});
