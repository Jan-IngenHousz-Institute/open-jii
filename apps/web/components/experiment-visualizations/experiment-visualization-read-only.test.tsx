import {
  createExperimentDataTable,
  createExperimentTable,
  createVisualization,
} from "@/test/factories";
import { server } from "@/test/msw/server";
import { render, screen, userEvent, waitFor, within } from "@/test/test-utils";
import { useContext, useEffect } from "react";
import { describe, expect, it, vi } from "vitest";

import { contract } from "@repo/api/contract";
import type { ChartFigureSource } from "@repo/ui/components/charts/figure-export";
import { ChartFigureRegistration } from "@repo/ui/components/charts/figure-export-context";
import type * as PlotlyChartModule from "@repo/ui/components/charts/plotly-chart";

import ExperimentVisualizationReadOnly from "./experiment-visualization-read-only";

const renderFigure = vi.fn<ChartFigureSource["render"]>();

vi.mock("@repo/ui/components/charts/plotly-chart", async (importOriginal) => ({
  ...(await importOriginal<typeof PlotlyChartModule>()),
  PlotlyChart: function PlotlyChartStub() {
    const register = useContext(ChartFigureRegistration);
    useEffect(() => register?.({ render: renderFigure }), [register]);
    return null;
  },
}));

// Convenience: data response that backs the renderer's data fetch with
// just enough rows to keep the chart from rendering its empty-state.
function dataTable(truncated = false) {
  return createExperimentDataTable({
    name: "test_table",
    data: {
      columns: [
        { name: "time", type_name: "DOUBLE", type_text: "DOUBLE" },
        { name: "value", type_name: "DOUBLE", type_text: "DOUBLE" },
      ],
      rows: [
        { time: 1, value: 10 },
        { time: 2, value: 20 },
      ],
      totalRows: truncated ? 12_000 : 2,
      truncated,
    },
  });
}

function mountChartRead(truncated = false) {
  const table = dataTable(truncated);
  server.mount(contract.experiments.queryExperimentData, { body: [table] });
  server.mount(contract.experiments.getExperimentTableColumns, {
    body: { columns: table.data?.columns ?? [] },
  });
  server.mount(contract.experiments.getExperimentTables, {
    body: [createExperimentTable({ identifier: table.name })],
  });
}

describe("ExperimentVisualizationReadOnly", () => {
  it("shows the loading message while the visualization request is in flight", () => {
    server.mount(contract.experiments.getExperimentVisualization, {
      body: createVisualization({ id: "viz-1" }),
      delay: 100,
    });

    render(<ExperimentVisualizationReadOnly experimentId="exp-1" visualizationId="viz-1" />);

    expect(screen.getByText("ui.messages.loading")).toBeInTheDocument();
  });

  it("shows the failure card with a back button when the request errors", async () => {
    server.mount(contract.experiments.getExperimentVisualization, { status: 500 });

    render(<ExperimentVisualizationReadOnly experimentId="exp-1" visualizationId="viz-1" />);

    await waitFor(() => {
      expect(screen.getByText("ui.messages.failedToLoad")).toBeInTheDocument();
    });
    expect(screen.getByRole("button", { name: /ui\.actions\.back/ })).toBeInTheDocument();
  });

  it("renders the visualization name once data arrives", async () => {
    server.mount(contract.experiments.getExperimentVisualization, {
      body: createVisualization({ id: "viz-42", name: "My Chart" }),
    });
    mountChartRead();

    render(<ExperimentVisualizationReadOnly experimentId="exp-1" visualizationId="viz-42" />);

    await waitFor(() => {
      expect(screen.getByText("My Chart")).toBeInTheDocument();
    });
  });

  it("renders the description when present on the visualization", async () => {
    server.mount(contract.experiments.getExperimentVisualization, {
      body: createVisualization({ id: "viz-1", description: "Some description" }),
    });
    mountChartRead();

    render(<ExperimentVisualizationReadOnly experimentId="exp-1" visualizationId="viz-1" />);

    await waitFor(() => {
      expect(screen.getByText("Some description")).toBeInTheDocument();
    });
  });

  it.each(["png", "svg"] as const)(
    "downloads %s from an archived chart and includes a truncated read",
    async (format) => {
      server.mount(contract.experiments.getExperimentVisualization, {
        body: createVisualization({ id: "viz-1", name: "Archived chart" }),
      });
      mountChartRead(true);
      const blob = new Blob(["figure"], {
        type: format === "png" ? "image/png" : "image/svg+xml",
      });
      renderFigure.mockResolvedValue(blob);
      const downloads: string[] = [];
      const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
        this: HTMLAnchorElement,
      ) {
        downloads.push(this.download);
      });
      const createObjectURL = vi.fn(() => "blob:archived-figure");
      const revokeObjectURL = vi.fn();
      vi.stubGlobal(
        "URL",
        class extends URL {
          static createObjectURL = createObjectURL;
          static revokeObjectURL = revokeObjectURL;
        },
      );

      try {
        const user = userEvent.setup();
        render(<ExperimentVisualizationReadOnly experimentId="exp-1" visualizationId="viz-1" />);
        const exportButton = await screen.findByRole("button", {
          name: "workspace.exportFigure.title",
        });
        await waitFor(() => expect(exportButton).toBeEnabled());
        await user.click(exportButton);
        const dialog = within(screen.getByRole("dialog"));
        expect(dialog.getByRole("checkbox")).not.toBeChecked();

        if (format === "svg") {
          await user.click(dialog.getByRole("radio", { name: "SVG" }));
          await user.click(dialog.getByRole("checkbox"));
        }
        await user.click(dialog.getByRole("button", { name: "workspace.exportFigure.download" }));

        const options =
          format === "png"
            ? { format, dpi: 300, caption: undefined }
            : {
                format,
                caption: {
                  name: "Archived chart",
                  url:
                    window.location.origin +
                    "/en-US/platform/experiments-archive/exp-1/analysis/visualizations/viz-1",
                },
              };
        expect(renderFigure).toHaveBeenLastCalledWith({
          ...options,
          truncationNotice: "charts.truncated",
        });
        expect(createObjectURL).toHaveBeenCalledWith(blob);
        expect(downloads).toEqual(["Archived chart." + format]);
        await waitFor(() => expect(revokeObjectURL).toHaveBeenCalled(), { timeout: 2_000 });
      } finally {
        vi.unstubAllGlobals();
        click.mockRestore();
      }
    },
    10_000,
  );

  it("navigates back to the experiments-archive overview when the back button is clicked", async () => {
    server.mount(contract.experiments.getExperimentVisualization, { status: 500 });

    const { router } = render(
      <ExperimentVisualizationReadOnly experimentId="exp-99" visualizationId="viz-1" />,
    );

    await waitFor(() => {
      expect(screen.getByRole("button", { name: /ui\.actions\.back/ })).toBeInTheDocument();
    });

    screen.getByRole("button", { name: /ui\.actions\.back/ }).click();
    expect(router.push).toHaveBeenCalledWith("/en-US/platform/experiments-archive/exp-99");
  });
});
