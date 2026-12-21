import { DashboardSharedReadsProvider } from "@/components/experiment-dashboards/dashboard-shared-reads-context";
import { useDashboardTableNames } from "@/components/experiment-dashboards/use-dashboard-table-names";
import { useAxisRanges } from "@/components/experiment-visualizations/charts/hooks/use-axis-ranges";
import { useExperimentVisualization } from "@/hooks/experiment/useExperimentVisualization/useExperimentVisualization";
import { experimentVisualizationIndexOptions } from "@/hooks/experiment/useExperimentVisualizationIndex/useExperimentVisualizationIndex";
import { orpc } from "@/lib/orpc";
import { createVisualization, createVisualizationWidget } from "@/test/factories";
import { server } from "@/test/msw/server";
import { act, createTestQueryClient, render, renderHook, screen, waitFor } from "@/test/test-utils";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { contract } from "@repo/api/contract";
import type { ExperimentVisualization } from "@repo/api/domains/experiment/visualizations/experiment-visualizations.schema";

import VisualizationWidgetView from "./visualization-widget";

vi.mock("../../../experiment-visualizations/experiment-visualization-renderer", () => ({
  default: function Chart({ visualization }: { visualization: ExperimentVisualization }) {
    const { ranges, onRelayout } = useAxisRanges();
    return (
      <button
        data-testid="viz-renderer"
        data-table={visualization.dataConfig.tableName}
        data-range={ranges.x?.join(",") ?? "full"}
        onClick={() => onRelayout({ "xaxis.range": [1, 4] })}
      >
        {visualization.name}
      </button>
    );
  },
}));

function LinkedCharts({ ids, hidden }: { ids: string[]; hidden?: string }) {
  const widgets = ids.map((visualizationId, index) =>
    createVisualizationWidget({
      id: `widget-${index}`,
      config: { visualizationId, showTitle: false, showDescription: false },
    }),
  );
  const tables = useDashboardTableNames("exp-1", widgets);
  return (
    <DashboardSharedReadsProvider experimentId="exp-1" widgets={widgets}>
      <output>{tables?.join(",")}</output>
      {widgets
        .filter((widget) => widget.config.visualizationId !== hidden)
        .map((widget) => (
          <VisualizationWidgetView key={widget.id} widget={widget} experimentId="exp-1" />
        ))}
    </DashboardSharedReadsProvider>
  );
}

function dashboardClient() {
  const client = createTestQueryClient();
  client.setQueryDefaults(orpc.experiments.getExperimentVisualization.key(), { gcTime: Infinity });
  client.setQueryDefaults(orpc.experiments.listExperimentVisualizations.key(), {
    gcTime: Infinity,
  });
  return client;
}

describe("VisualizationWidgetView", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([false, true])(
    "uses the newest chart for rendering and freshness across overlapping lists (newer local save: %s)",
    async (saveLocally) => {
      const client = dashboardClient();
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

  it("updates freshness when an older detail refetches within a fresh linked set", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const start = Date.now();
    const x = createVisualization({ dataConfig: { tableName: "old", dataSources: [] } });
    const y = createVisualization();
    const moved = {
      ...x,
      updatedAt: "2025-01-01T00:00:00Z",
      dataConfig: { tableName: "new", dataSources: [] },
    };
    server.mount(contract.experiments.getExperimentTables, { body: [] });
    server.mount(contract.experiments.listExperimentVisualizations, { body: [x] });
    const single = server.mount(contract.experiments.getExperimentVisualization, { body: moved });
    const { rerender } = render(<LinkedCharts key="a" ids={[x.id]} />, {
      queryClient: dashboardClient(),
    });
    await screen.findByText(x.name);
    vi.setSystemTime(start + 90_000);
    const list = server.mount(contract.experiments.listExperimentVisualizations, { body: [x, y] });
    rerender(<LinkedCharts key="b" ids={[x.id, y.id]} />);
    await screen.findByText(y.name);
    expect(screen.getByRole("status")).toHaveTextContent("old,test_table");
    rerender(<div />);

    vi.setSystemTime(start + 150_000);
    rerender(<LinkedCharts key="b" ids={[x.id, y.id]} />);
    await waitFor(() => expect(screen.getByText(x.name)).toHaveAttribute("data-table", "new"));
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("new,test_table"));
    expect(list.callCount).toBe(1);
    expect(single.callCount).toBe(1);
    expect(single.params.visualizationId).toBe(x.id);
  });

  it("shows a missing chart after a complete linked lookup omits a cached detail", async () => {
    const x = createVisualization();
    const y = createVisualization({ dataConfig: { tableName: "remaining", dataSources: [] } });
    server.mount(contract.experiments.getExperimentTables, { body: [] });
    server.mount(contract.experiments.listExperimentVisualizations, { body: [x] });
    const single = server.mount(contract.experiments.getExperimentVisualization, { status: 404 });
    const { rerender } = render(<LinkedCharts ids={[x.id]} />, { queryClient: dashboardClient() });
    await screen.findByText(x.name);
    server.mount(contract.experiments.listExperimentVisualizations, { body: [y] });
    rerender(<LinkedCharts ids={[x.id, y.id]} />);
    await screen.findByText(y.name);
    expect(screen.queryByText(x.name)).not.toBeInTheDocument();
    expect(screen.getByText("widget.missingVisualization")).toBeInTheDocument();
    expect(screen.getByRole("status").textContent).toBe("remaining");
    rerender(<LinkedCharts ids={[x.id]} />);
    expect(screen.getByText("widget.missingVisualization")).toBeInTheDocument();
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
    expect(single.called).toBe(false);
  });

  it("does not restore a deleted chart when an earlier dashboard refresh finishes last", async () => {
    const client = dashboardClient();
    const x = createVisualization({ name: "Removed" });
    const a = createVisualization({ name: "First" });
    const b = createVisualization({ name: "Second" });
    const ids = [x.id, a.id].sort();
    const queryKey = experimentVisualizationIndexOptions("exp-1", ids).queryKey;
    server.mount(contract.experiments.getExperimentTables, { body: [] });
    server.mount(contract.experiments.listExperimentVisualizations, { body: [x, a] });
    render(<LinkedCharts ids={ids} />, { queryClient: client });
    await screen.findByText("Removed");
    const held = Promise.withResolvers<void>();
    const first = server.mount(contract.experiments.listExperimentVisualizations, {
      body: [x, { ...a, name: "Updated first", updatedAt: "2025-01-01T00:00:00Z" }],
      unblock: held.promise,
    });
    const refresh = client.refetchQueries({ queryKey, exact: true });
    await waitFor(() => expect(first.called).toBe(true));
    server.mount(contract.experiments.listExperimentVisualizations, { body: [b] });
    render(<LinkedCharts ids={[x.id, b.id]} />, { queryClient: client });
    await screen.findByText("Second");
    await waitFor(() => expect(screen.getAllByText("widget.missingVisualization")).toHaveLength(2));
    held.resolve();
    await act(async () => refresh);
    await screen.findByText("Updated first");
    expect(screen.queryByText("Removed")).not.toBeInTheDocument();
    expect(screen.getAllByText("widget.missingVisualization")).toHaveLength(2);

    server.mount(contract.experiments.listExperimentVisualizations, { body: [x, a] });
    await act(() => client.refetchQueries({ queryKey, exact: true }));
    await screen.findByText("Removed");
  });

  it("does not apply an older omission to a newer match on another dashboard", async () => {
    const client = dashboardClient();
    const x = createVisualization();
    const b = createVisualization();
    const held = Promise.withResolvers<void>();
    const earlier = server.mount(contract.experiments.listExperimentVisualizations, {
      body: [],
      unblock: held.promise,
    });
    const first = client.fetchQuery(experimentVisualizationIndexOptions("exp-1", [x.id]));
    await waitFor(() => expect(earlier.called).toBe(true));
    server.mount(contract.experiments.listExperimentVisualizations, { body: [x, b] });
    const later = experimentVisualizationIndexOptions("exp-1", [x.id, b.id]);
    await client.fetchQuery(later);
    held.resolve();
    expect(await first).toEqual([x]);
    expect(client.getQueryData(later.queryKey)).toEqual([x, b]);
  });

  it("keeps a complete omission when the same dashboard's background refresh fails", async () => {
    const client = dashboardClient();
    const x = createVisualization({ name: "Removed" });
    const b = createVisualization();
    server.mount(contract.experiments.getExperimentTables, { body: [] });
    server.mount(contract.experiments.listExperimentVisualizations, { body: [x] });
    const { rerender } = render(<LinkedCharts ids={[x.id]} />, { queryClient: client });
    await screen.findByText(x.name);
    const ids = [x.id, b.id].sort();
    const queryKey = experimentVisualizationIndexOptions("exp-1", ids).queryKey;
    server.mount(contract.experiments.listExperimentVisualizations, { body: [b] });
    rerender(<LinkedCharts ids={ids} />);
    await screen.findByText("widget.missingVisualization");
    const single = server.mount(contract.experiments.getExperimentVisualization, { body: x });
    server.mount(contract.experiments.listExperimentVisualizations, { status: 500 });
    await act(() => client.refetchQueries({ queryKey, exact: true }));
    expect(client.getQueryState(queryKey)?.status).toBe("error");
    rerender(<LinkedCharts ids={ids} />);
    expect(screen.queryByText(x.name)).not.toBeInTheDocument();
    expect(screen.getByText("widget.missingVisualization")).toBeInTheDocument();
    expect(single.called).toBe(false);
  });

  it("keeps known omissions through a pending and then failed new batch, falling back only for unknown links", async () => {
    const x = createVisualization({ name: "Removed" });
    const b = createVisualization();
    const c = createVisualization({ name: "New" });
    server.mount(contract.experiments.getExperimentTables, { body: [] });
    server.mount(contract.experiments.listExperimentVisualizations, { body: [x] });
    const { rerender } = render(<LinkedCharts ids={[x.id]} />, { queryClient: dashboardClient() });
    await screen.findByText(x.name);
    server.mount(contract.experiments.listExperimentVisualizations, { body: [b] });
    rerender(<LinkedCharts ids={[x.id, b.id]} />);
    await screen.findByText("widget.missingVisualization");

    rerender(<div />);
    const held = Promise.withResolvers<void>();
    const batch = server.mount(contract.experiments.listExperimentVisualizations, {
      status: 500,
      unblock: held.promise,
    });
    const single = server.mount(contract.experiments.getExperimentVisualization, { body: c });
    rerender(<LinkedCharts ids={[x.id, c.id]} />);
    await waitFor(() => expect(batch.called).toBe(true));
    expect(screen.queryByText(x.name)).not.toBeInTheDocument();
    held.resolve();
    await screen.findByText(c.name);
    expect(screen.queryByText(x.name)).not.toBeInTheDocument();
    expect(screen.getByText("widget.missingVisualization")).toBeInTheDocument();
    expect(single.calls.map((call) => call.params.visualizationId)).toEqual([c.id]);
  });

  it("falls back to a detail read when the linked request fails", async () => {
    const chart = createVisualization();
    server.mount(contract.experiments.listExperimentVisualizations, { status: 500 });
    const detail = server.mount(contract.experiments.getExperimentVisualization, { body: chart });
    render(<LinkedCharts ids={[chart.id]} />);
    await screen.findByText(chart.name);
    expect(detail.callCount).toBe(1);
  });

  it("uses the later linked version when a chart first comes into view on a cached dashboard", async () => {
    const x = createVisualization({ dataConfig: { tableName: "old", dataSources: [] } });
    const y = createVisualization();
    const z = createVisualization();
    const newer = {
      ...x,
      updatedAt: "2025-01-01T00:00:00Z",
      dataConfig: { tableName: "new", dataSources: [] },
    };
    server.mount(contract.experiments.getExperimentTables, { body: [] });
    server.mount(contract.experiments.listExperimentVisualizations, { body: [x, y] });
    const single = server.mount(contract.experiments.getExperimentVisualization, { status: 404 });
    const { rerender } = render(<LinkedCharts key="a" ids={[x.id, y.id]} hidden={x.id} />, {
      queryClient: dashboardClient(),
    });
    await screen.findByText(y.name);
    const list = server.mount(contract.experiments.listExperimentVisualizations, {
      body: [newer, z],
    });
    rerender(<LinkedCharts key="b" ids={[x.id, z.id]} hidden={x.id} />);
    await screen.findByText(z.name);
    expect(screen.queryByText(x.name)).not.toBeInTheDocument();
    rerender(<LinkedCharts key="a" ids={[x.id, y.id]} />);
    expect(screen.getByText(x.name)).toHaveAttribute("data-table", "new");
    expect(screen.getByRole("status")).toHaveTextContent("new,test_table");
    expect(list.callCount).toBe(1);
    expect(single.called).toBe(false);
  });

  it("keeps a newer batch when the first detail read finishes last", async () => {
    const old = createVisualization({ name: "Old" });
    const newer = { ...old, name: "New", updatedAt: "2025-01-01T00:00:00Z" };
    const queryClient = dashboardClient();
    const detail = Promise.withResolvers<void>();
    const single = server.mount(contract.experiments.getExperimentVisualization, {
      body: old,
      unblock: detail.promise,
    });
    const { result } = renderHook(() => useExperimentVisualization(old.id, "exp-1"), {
      queryClient,
    });
    await waitFor(() => expect(single.called).toBe(true));
    server.mount(contract.experiments.getExperimentTables, { body: [] });
    server.mount(contract.experiments.listExperimentVisualizations, { body: [newer] });
    render(<LinkedCharts ids={[old.id]} />, { queryClient });
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("test_table"));
    detail.resolve();
    await waitFor(() => expect(result.current.isFetching).toBe(false));
    expect(result.current.data?.name).toBe("New");
    expect(screen.getByText("New")).toBeInTheDocument();
  });

  it.each([500, 404, 403])(
    "handles a late detail error %i after a newer linked result",
    async (status) => {
      const chart = createVisualization();
      const queryClient = dashboardClient();
      const detail = Promise.withResolvers<void>();
      const single = server.mount(contract.experiments.getExperimentVisualization, {
        status,
        unblock: detail.promise,
      });
      const { result } = renderHook(() => useExperimentVisualization(chart.id, "exp-1"), {
        queryClient,
      });
      await waitFor(() => expect(single.called).toBe(true));
      server.mount(contract.experiments.getExperimentTables, { body: [] });
      server.mount(contract.experiments.listExperimentVisualizations, { body: [chart] });
      render(<LinkedCharts ids={[chart.id]} />, { queryClient });
      await screen.findByText(chart.name);
      detail.resolve();
      await waitFor(() => expect(result.current.isFetching).toBe(false));
      if (status !== 500) {
        expect(await screen.findByText("widget.missingVisualization")).toBeInTheDocument();
      } else {
        expect(screen.getByText(chart.name)).toBeInTheDocument();
      }
    },
  );

  it("resets zoom only when the chart inside the same widget changes", async () => {
    const user = userEvent.setup();
    const x = createVisualization();
    const z = createVisualization();
    server.mount(contract.experiments.getExperimentTables, { body: [] });
    server.mount(contract.experiments.listExperimentVisualizations, { body: [z] });
    const { rerender } = render(<LinkedCharts ids={[z.id]} />, { queryClient: dashboardClient() });
    await screen.findByText(z.name);
    server.mount(contract.experiments.listExperimentVisualizations, { body: [x] });
    rerender(<LinkedCharts ids={[x.id]} />);
    await user.click(await screen.findByText(x.name));
    expect(screen.getByText(x.name)).toHaveAttribute("data-range", "1,4");
    rerender(<LinkedCharts ids={[z.id]} />);
    expect(screen.getByText(z.name)).toHaveAttribute("data-range", "full");
  });

  it("keeps the unchanged widget mounted while a different link is loading", async () => {
    const x = createVisualization({ id: crypto.randomUUID(), name: "Keep me" });
    const y = createVisualization({ id: crypto.randomUUID() });
    const z = createVisualization({ id: crypto.randomUUID(), name: "New link" });
    server.mount(contract.experiments.getExperimentTables, { body: [] });
    server.mount(contract.experiments.listExperimentVisualizations, { body: [x, y] });
    const single = server.mount(contract.experiments.getExperimentVisualization, { status: 404 });
    const { rerender } = render(<LinkedCharts ids={[x.id, y.id]} />);
    const original = await screen.findByText("Keep me");
    await userEvent.setup().click(original);
    const batch = Promise.withResolvers<void>();
    const list = server.mount(contract.experiments.listExperimentVisualizations, {
      body: [x, z],
      unblock: batch.promise,
    });
    rerender(<LinkedCharts ids={[x.id, z.id]} />);
    await waitFor(() => expect(list.called).toBe(true));
    expect(screen.queryByText("Keep me")).toBe(original);
    expect(original).toHaveAttribute("data-range", "1,4");
    expect(screen.queryByText(y.name)).not.toBeInTheDocument();
    batch.resolve();
    await screen.findByText("New link");
    expect(screen.getByText("Keep me")).toBe(original);
    expect(original).toHaveAttribute("data-range", "1,4");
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
