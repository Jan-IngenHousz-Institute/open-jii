import { DashboardSharedReadsProvider } from "@/components/experiment-dashboards/dashboard-shared-reads-context";
import { useDashboardTableNames } from "@/components/experiment-dashboards/use-dashboard-table-names";
import { orpc } from "@/lib/orpc";
import { createVisualization, createVisualizationWidget } from "@/test/factories";
import { server } from "@/test/msw/server";
import { act, createTestQueryClient, render, screen, waitFor } from "@/test/test-utils";
import { describe, expect, it, vi } from "vitest";

import { contract } from "@repo/api/contract";
import type { ExperimentVisualization } from "@repo/api/domains/experiment/visualizations/experiment-visualizations.schema";

import VisualizationWidgetView from "./visualization-widget";

vi.mock("../../../experiment-visualizations/experiment-visualization-renderer", () => ({
  default: ({ visualization }: { visualization: ExperimentVisualization }) => (
    <div data-testid="viz-renderer" data-table={visualization.dataConfig.tableName}>
      {visualization.name}
    </div>
  ),
}));

function LinkedCharts({ ids }: { ids: string[] }) {
  const widgets = ids.map((visualizationId) =>
    createVisualizationWidget({
      config: { visualizationId, showTitle: false, showDescription: false },
    }),
  );
  const tables = useDashboardTableNames("exp-1", widgets);
  return (
    <DashboardSharedReadsProvider experimentId="exp-1" widgets={widgets}>
      <output>{tables?.join(",")}</output>
      {widgets.map((widget) => (
        <VisualizationWidgetView
          key={widget.config.visualizationId}
          widget={widget}
          experimentId="exp-1"
        />
      ))}
    </DashboardSharedReadsProvider>
  );
}

describe("VisualizationWidgetView", () => {
  it.each([false, true])(
    "uses the newest chart for rendering and freshness across overlapping lists (newer local save: %s)",
    async (saveLocally) => {
      const client = createTestQueryClient();
      client.setQueryDefaults(orpc.experiments.getExperimentVisualization.key(), {
        gcTime: Infinity,
      });
      client.setQueryDefaults(orpc.experiments.listExperimentVisualizations.key(), {
        gcTime: Infinity,
      });
      const x = createVisualization({
        id: crypto.randomUUID(),
        dataConfig: { tableName: "old", dataSources: [] },
      });
      const y = createVisualization({ id: crypto.randomUUID(), name: "Second chart" });
      const changed = {
        ...x,
        updatedAt: "2025-01-01T00:00:00Z",
        dataConfig: { tableName: "new", dataSources: [] },
      };
      const single = server.mount(contract.experiments.getExperimentVisualization, { status: 404 });
      server.mount(contract.experiments.getExperimentTables, { body: [] });
      server.mount(contract.experiments.listExperimentVisualizations, { body: [x] });
      const { rerender } = render(<LinkedCharts key="a" ids={[x.id]} />, { queryClient: client });
      expect(await screen.findByTestId("viz-renderer")).toHaveAttribute("data-table", "old");

      const batch = Promise.withResolvers<void>();
      const list = server.mount(contract.experiments.listExperimentVisualizations, {
        body: [changed, y],
        unblock: batch.promise,
      });
      rerender(<LinkedCharts key="b" ids={[x.id, y.id]} />);
      await waitFor(() => expect(list.called).toBe(true));
      if (saveLocally) {
        act(() => {
          client.setQueryData(
            orpc.experiments.getExperimentVisualization.queryKey({
              input: { id: "exp-1", visualizationId: x.id },
            }),
            {
              ...x,
              updatedAt: "2026-01-01T00:00:00Z",
              dataConfig: { tableName: "saved", dataSources: [] },
            },
          );
        });
      }
      batch.resolve();
      await screen.findByText("Second chart");
      const table = saveLocally ? "saved" : "new";
      expect(screen.getByText(x.name)).toHaveAttribute("data-table", table);
      expect(screen.getByRole("status")).toHaveTextContent(table + ",test_table");

      rerender(<LinkedCharts key="a" ids={[x.id]} />);
      expect(screen.getByText(x.name)).toHaveAttribute("data-table", table);
      expect(screen.getByRole("status").textContent).toBe(table);
      expect(list.callCount).toBe(1);
      expect(single.called).toBe(false);
    },
  );

  it("keeps the unchanged widget mounted while a different link is loading", async () => {
    const x = createVisualization({ id: crypto.randomUUID(), name: "Keep me" });
    const y = createVisualization({ id: crypto.randomUUID() });
    const z = createVisualization({ id: crypto.randomUUID(), name: "New link" });
    server.mount(contract.experiments.getExperimentTables, { body: [] });
    server.mount(contract.experiments.listExperimentVisualizations, { body: [x, y] });
    const single = server.mount(contract.experiments.getExperimentVisualization, { status: 404 });
    const { rerender } = render(<LinkedCharts ids={[x.id, y.id]} />);
    const original = await screen.findByText("Keep me");
    const batch = Promise.withResolvers<void>();
    const list = server.mount(contract.experiments.listExperimentVisualizations, {
      body: [x, z],
      unblock: batch.promise,
    });
    rerender(<LinkedCharts ids={[x.id, z.id]} />);
    await waitFor(() => expect(list.called).toBe(true));
    expect(screen.queryByText("Keep me")).toBe(original);
    expect(screen.queryByText(y.name)).not.toBeInTheDocument();
    batch.resolve();
    await screen.findByText("New link");
    expect(screen.getByText("Keep me")).toBe(original);
    expect(single.called).toBe(false);
  });

  it("shows the empty state when no visualization is linked", () => {
    const widget = createVisualizationWidget({
      config: { visualizationId: undefined, showTitle: true, showDescription: false },
    });
    render(<VisualizationWidgetView widget={widget} experimentId="exp-1" />);
    expect(screen.getByText("widget.emptyVisualization")).toBeInTheDocument();
    expect(screen.getByText("widget.emptyVisualizationDescription")).toBeInTheDocument();
  });

  it("renders the linked visualization once data has loaded", async () => {
    const viz = createVisualization({ name: "My Chart" });
    server.mount(contract.experiments.listExperimentVisualizations, { body: [] });
    server.mount(contract.experiments.getExperimentVisualization, { body: viz });
    const widget = createVisualizationWidget({
      config: { visualizationId: viz.id, showTitle: true, showDescription: false },
    });

    render(<VisualizationWidgetView widget={widget} experimentId="exp-1" />);
    await waitFor(() => expect(screen.getByTestId("viz-renderer")).toHaveTextContent("My Chart"));
  });

  it("reads the visualization from the experiment's list instead of its own request", async () => {
    const viz = createVisualization({ name: "Listed Chart" });
    server.mount(contract.experiments.listExperimentVisualizations, { body: [viz] });
    const single = server.mount(contract.experiments.getExperimentVisualization, { body: viz });
    const widget = createVisualizationWidget({
      config: { visualizationId: viz.id, showTitle: true, showDescription: false },
    });

    render(<VisualizationWidgetView widget={widget} experimentId="exp-1" />);
    await waitFor(() =>
      expect(screen.getByTestId("viz-renderer")).toHaveTextContent("Listed Chart"),
    );
    expect(single.called).toBe(false);
  });

  it("shows the missing-viz empty state when the fetch errors out", async () => {
    server.mount(contract.experiments.listExperimentVisualizations, { body: [] });
    server.mount(contract.experiments.getExperimentVisualization, { status: 404 });
    const widget = createVisualizationWidget({
      config: {
        visualizationId: "00000000-0000-0000-0000-000000000001",
        showTitle: true,
        showDescription: false,
      },
    });

    render(<VisualizationWidgetView widget={widget} experimentId="exp-1" />);
    await waitFor(() =>
      expect(screen.getByText("widget.missingVisualization")).toBeInTheDocument(),
    );
  });
});
