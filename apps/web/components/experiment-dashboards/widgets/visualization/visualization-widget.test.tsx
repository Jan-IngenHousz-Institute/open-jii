import { DashboardSharedReadsProvider } from "@/components/experiment-dashboards/dashboard-shared-reads-context";
import { useDashboardTableNames } from "@/components/experiment-dashboards/use-dashboard-table-names";
import { useAxisRanges } from "@/components/experiment-visualizations/charts/hooks/use-axis-ranges";
import { useExperimentVisualization } from "@/hooks/experiment/useExperimentVisualization/useExperimentVisualization";
import { useExperimentVisualizationDelete } from "@/hooks/experiment/useExperimentVisualizationDelete/useExperimentVisualizationDelete";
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
    await waitFor(() => expect(screen.getAllByText("Removed")).toHaveLength(2));
  });

  it("restores readable links on a warm dashboard without aging other lists or adding unrelated charts", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const start = Date.now();
    const client = dashboardClient();
    const x = createVisualization({
      name: "Original",
      dataConfig: { tableName: "old", dataSources: [] },
    });
    const recovered = {
      ...x,
      name: "Recovered",
      updatedAt: "2025-01-01T00:00:00Z",
      dataConfig: { tableName: "back", dataSources: [] },
    };
    const a = createVisualization();
    const b = createVisualization();
    const c = createVisualization();
    const ids = [a.id, x.id].sort();
    const first = experimentVisualizationIndexOptions("exp-1", ids).queryKey;
    const unrelated = experimentVisualizationIndexOptions("exp-1", [a.id]).queryKey;
    client.setQueryData(unrelated, [a]);
    server.mount(contract.experiments.getExperimentTables, { body: [] });
    server.mount(contract.experiments.listExperimentVisualizations, { body: [a, x] });
    const { rerender } = render(<LinkedCharts ids={[a.id, x.id]} />, { queryClient: client });
    await screen.findByText("Original");
    const initialTime = client.getQueryState(first)?.dataUpdatedAt;
    vi.setSystemTime(start + 10_000);
    server.mount(contract.experiments.listExperimentVisualizations, { body: [b] });
    rerender(<LinkedCharts ids={[b.id, x.id]} />);
    await screen.findByText("widget.missingVisualization");
    expect(client.getQueryData(first)).toEqual([a]);

    vi.setSystemTime(start + 20_000);
    const list = server.mount(contract.experiments.listExperimentVisualizations, {
      body: [c, recovered],
    });
    rerender(<LinkedCharts ids={[c.id, x.id]} />);
    await screen.findByText("Recovered");
    rerender(<LinkedCharts ids={[a.id, x.id]} />);
    expect(screen.getByText("Recovered")).toHaveAttribute("data-table", "back");
    expect(screen.getByRole("status")).toHaveTextContent("test_table,back");
    expect(client.getQueryState(first)?.dataUpdatedAt).toBe(initialTime);
    expect(client.getQueryData(unrelated)).toEqual([a]);
    expect(list.callCount).toBe(1);
  });

  it("does not put an optimistically deleted link back when a sibling list loads", async () => {
    const client = dashboardClient();
    const x = createVisualization();
    const b = createVisualization();
    server.mount(contract.experiments.listExperimentVisualizations, { body: [x] });
    const first = experimentVisualizationIndexOptions("exp-1", [x.id]);
    await client.fetchQuery(first);
    const deletion = Promise.withResolvers<void>();
    server.mount(contract.experiments.deleteExperimentVisualization, { unblock: deletion.promise });
    const { result } = renderHook(
      () => useExperimentVisualizationDelete({ experimentId: "exp-1" }),
      { queryClient: client },
    );
    act(() => result.current.mutate({ id: "exp-1", visualizationId: x.id }));
    await waitFor(() => expect(client.getQueryData(first.queryKey)).toEqual([]));
    const sibling = { ...experimentVisualizationIndexOptions("exp-1", [x.id, b.id]), staleTime: 0 };
    server.mount(contract.experiments.listExperimentVisualizations, { body: [x, b] });
    await client.fetchQuery(sibling);
    expect(client.getQueryData(first.queryKey)).toEqual([]);
    // A second dashboard can also confirm the absence while the delete
    // is in flight. A subsequent stale positive must not undo the edit.
    server.mount(contract.experiments.listExperimentVisualizations, { body: [b] });
    await client.fetchQuery(sibling);
    server.mount(contract.experiments.listExperimentVisualizations, { body: [x, b] });
    await client.fetchQuery(sibling);
    expect(client.getQueryData(first.queryKey)).toEqual([]);
    deletion.resolve();
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
  });

  it.each([
    { status: 204, refresh: 500, listed: true },
    { status: 500, refresh: 500, listed: true },
    { status: 204, refresh: 200, listed: true },
    { status: 500, refresh: 200, listed: true },
    { status: 404, refresh: 500, listed: true },
    { status: 404, refresh: 500, listed: false },
  ])(
    "keeps a second dashboard consistent through delete $status and refresh $refresh (listed: $listed)",
    async ({ status, refresh, listed }) => {
      const queryClient = dashboardClient();
      const x = createVisualization({
        name: "Being deleted",
        dataConfig: { tableName: "first", dataSources: [] },
      });
      const y = createVisualization();
      const z = createVisualization({ dataConfig: { tableName: "third", dataSources: [] } });
      const first = experimentVisualizationIndexOptions("exp-1", [x.id, y.id].sort());
      server.mount(contract.experiments.getExperimentTables, { body: [] });
      server.mount(contract.experiments.listExperimentVisualizations, { body: [x, y] });
      const { rerender } = render(<LinkedCharts ids={[x.id, y.id]} />, { queryClient });
      await screen.findByText(x.name);

      const held = Promise.withResolvers<void>();
      server.mount(contract.experiments.deleteExperimentVisualization, {
        status,
        unblock: held.promise,
      });
      const { result } = renderHook(
        () => useExperimentVisualizationDelete({ experimentId: "exp-1" }),
        { queryClient },
      );
      act(() => result.current.mutate({ id: "exp-1", visualizationId: x.id }));
      await screen.findByText("widget.missingVisualization");

      server.mount(contract.experiments.listExperimentVisualizations, {
        body: listed ? [x, z] : [z],
      });
      rerender(<LinkedCharts key="second" ids={[x.id, z.id]} />);
      await screen.findByText(z.name);
      expect.soft(screen.queryByText(x.name)).not.toBeInTheDocument();
      expect.soft(screen.getByRole("status").textContent).toBe("third");

      const deleted = status === 204;
      const missing = deleted || status === 404 || !listed;
      const updated = server.mount(contract.experiments.listExperimentVisualizations, {
        status: refresh,
        body: missing ? [z] : [x, z],
      });
      held.resolve();
      await waitFor(() => expect(result.current.status).toBe(deleted ? "success" : "error"));
      expect(updated.callCount).toBe(1);
      expect(queryClient.getQueryData(first.queryKey)).toEqual(missing ? [y] : [x, y]);
      expect(screen.getByText(z.name)).toBeInTheDocument();
      if (missing) {
        expect(screen.queryByText(x.name)).not.toBeInTheDocument();
        expect(screen.getByText("widget.missingVisualization")).toBeInTheDocument();
        expect(screen.getByRole("status").textContent).toBe("third");
      } else {
        await screen.findByText(x.name);
        expect(screen.getByRole("status").textContent).toBe("first,third");
      }
    },
  );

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

  it.each(["settled", "detail first", "batch first"])(
    "keeps a newer inspector read when an older linked batch omits the chart (%s)",
    async (order) => {
      const queryClient = dashboardClient();
      const x = createVisualization({ dataConfig: { tableName: "readable", dataSources: [] } });
      const b = createVisualization();
      const held = Promise.withResolvers<void>();
      server.mount(contract.experiments.getExperimentTables, { body: [] });
      const batch = server.mount(contract.experiments.listExperimentVisualizations, {
        body: [b],
        unblock: held.promise,
      });
      render(<LinkedCharts ids={[x.id, b.id]} />, { queryClient });
      await waitFor(() => expect(batch.called).toBe(true));
      const inspector = Promise.withResolvers<void>();
      const detail = server.mount(contract.experiments.getExperimentVisualization, {
        body: x,
        unblock: inspector.promise,
      });
      const { result } = renderHook(() => useExperimentVisualization(x.id, "exp-1"), {
        queryClient,
      });
      await waitFor(() => expect(detail.called).toBe(true));
      if (order === "settled") {
        inspector.resolve();
        await waitFor(() => expect(result.current.data).toEqual(x));
        held.resolve();
      } else {
        const [first, second] = order === "batch first" ? [held, inspector] : [inspector, held];
        act(() => {
          first.resolve();
          second.resolve();
        });
      }
      await screen.findByText(b.name);
      await waitFor(() => expect(result.current.data).toEqual(x));
      await screen.findByText(x.name);
      expect(screen.getByRole("status").textContent).toBe("readable,test_table");
      expect(detail.callCount).toBe(1);
    },
  );

  it("does not undo a newer omission when an old inspector read finishes last", async () => {
    const queryClient = dashboardClient();
    const x = createVisualization({ dataConfig: { tableName: "removed", dataSources: [] } });
    const b = createVisualization();
    const held = Promise.withResolvers<void>();
    const detail = server.mount(contract.experiments.getExperimentVisualization, {
      body: x,
      unblock: held.promise,
    });
    const { result } = renderHook(() => useExperimentVisualization(x.id, "exp-1"), { queryClient });
    await waitFor(() => expect(detail.called).toBe(true));
    server.mount(contract.experiments.getExperimentTables, { body: [] });
    server.mount(contract.experiments.listExperimentVisualizations, { body: [b] });
    render(<LinkedCharts ids={[x.id, b.id]} />, { queryClient });
    await screen.findByText(b.name);
    held.resolve();
    await waitFor(() => expect(result.current.isFetching).toBe(false));
    expect(screen.getByText("widget.missingVisualization")).toBeInTheDocument();
    expect(screen.getByRole("status").textContent).toBe("test_table");
    expect(result.current.data).toBeUndefined();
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

  it.each([404, 403])(
    "remembers a detail %i through a later 500 until a successful read",
    async (status) => {
      vi.useFakeTimers({ toFake: ["Date"] });
      const start = Date.now();
      const client = dashboardClient();
      const x = createVisualization({
        name: "Previously readable",
        dataConfig: { tableName: "first", dataSources: [] },
      });
      const b = createVisualization();
      const queryKey = orpc.experiments.getExperimentVisualization.queryKey({
        input: { id: "exp-1", visualizationId: x.id },
      });
      server.mount(contract.experiments.getExperimentTables, { body: [] });
      server.mount(contract.experiments.listExperimentVisualizations, { body: [x] });
      const { rerender } = render(<LinkedCharts ids={[x.id]} />, { queryClient: client });
      await screen.findByText(x.name);
      rerender(<div />);

      vi.setSystemTime(start + 115_000);
      const list = server.mount(contract.experiments.listExperimentVisualizations, {
        body: [x, b],
      });
      const linked = <LinkedCharts ids={[x.id, b.id]} />;
      rerender(linked);
      await screen.findByText(b.name);
      rerender(<div />);

      vi.setSystemTime(start + 121_000);
      server.mount(contract.experiments.getExperimentVisualization, { status });
      rerender(linked);
      await screen.findByText("widget.missingVisualization");
      rerender(<div />);

      vi.setSystemTime(start + 138_000);
      server.mount(contract.experiments.getExperimentVisualization, { status: 500 });
      rerender(linked);
      await waitFor(() =>
        expect(client.getQueryState(queryKey)?.error).toMatchObject({ status: 500 }),
      );
      rerender(<LinkedCharts ids={[x.id, b.id]} />);
      expect(screen.queryByText(x.name)).not.toBeInTheDocument();
      expect(screen.getByText("widget.missingVisualization")).toBeInTheDocument();
      expect(screen.getByRole("status").textContent).toBe("test_table");
      rerender(<div />);

      vi.setSystemTime(start + 150_000);
      server.mount(contract.experiments.getExperimentVisualization, { body: x });
      rerender(linked);
      await screen.findByText(x.name);
      expect(screen.getByRole("status")).toHaveTextContent("first,test_table");
      expect(list.callCount).toBe(1);
    },
  );

  it("only lets a new linked lookup recover a denied chart, even with an unchanged saved date", async () => {
    const client = dashboardClient();
    const x = createVisualization();
    const b = createVisualization();
    const queryKey = orpc.experiments.getExperimentVisualization.queryKey({
      input: { id: "exp-1", visualizationId: x.id },
    });
    server.mount(contract.experiments.getExperimentTables, { body: [] });
    server.mount(contract.experiments.listExperimentVisualizations, { body: [x] });
    render(<LinkedCharts ids={[x.id]} />, { queryClient: client });
    await screen.findByText(x.name);
    const held = Promise.withResolvers<void>();
    const earlier = server.mount(contract.experiments.listExperimentVisualizations, {
      body: [x, b],
      unblock: held.promise,
    });
    const other = experimentVisualizationIndexOptions("exp-1", [x.id, b.id]);
    const pending = client.fetchQuery(other);
    await waitFor(() => expect(earlier.called).toBe(true));
    server.mount(contract.experiments.getExperimentVisualization, { status: 403 });
    await act(() => client.refetchQueries({ queryKey, exact: true }));
    await screen.findByText("widget.missingVisualization");
    held.resolve();
    await act(async () => {
      await pending;
    });
    expect(client.getQueryState(queryKey)?.error).toMatchObject({ status: 403 });
    expect(screen.queryByText(x.name)).not.toBeInTheDocument();
    server.mount(contract.experiments.listExperimentVisualizations, { body: [x, b] });
    await act(() => client.refetchQueries({ queryKey: other.queryKey, exact: true }));
    await screen.findByText(x.name);
    expect(screen.getByRole("status")).toHaveTextContent(x.dataConfig.tableName);
  });

  it.each([
    { status: 404, recovery: "batch" },
    { status: 403, recovery: "batch" },
    { status: 404, recovery: "detail" },
  ])(
    "keeps a cold inspector's $status until a newer $recovery succeeds",
    async ({ status, recovery }) => {
      const queryClient = dashboardClient();
      const x = createVisualization({
        name: "Obsolete",
        dataConfig: { tableName: "old", dataSources: [] },
      });
      const b = createVisualization();
      const ids = [x.id, b.id].sort();
      const { queryKey } = experimentVisualizationIndexOptions("exp-1", ids);
      const held = Promise.withResolvers<void>();
      server.mount(contract.experiments.getExperimentTables, { body: [] });
      const batch = server.mount(contract.experiments.listExperimentVisualizations, {
        body: [x, b],
        unblock: held.promise,
      });
      render(<LinkedCharts ids={[x.id, b.id]} />, { queryClient });
      await waitFor(() => expect(batch.called).toBe(true));
      const detail = server.mount(contract.experiments.getExperimentVisualization, { status });
      const { result } = renderHook(() => useExperimentVisualization(x.id, "exp-1"), {
        queryClient,
      });
      await waitFor(() => expect(result.current.error).toMatchObject({ status }));
      held.resolve();
      await screen.findByText(b.name);
      expect(result.current.data).toBeUndefined();
      expect(result.current.error).toMatchObject({ status });
      expect(screen.getByText("widget.missingVisualization")).toBeInTheDocument();
      expect(screen.queryByText(x.name)).not.toBeInTheDocument();
      expect(screen.getByRole("status").textContent).toBe("test_table");

      const recovered = {
        ...x,
        name: "Readable",
        dataConfig: { tableName: "new", dataSources: [] },
      };
      if (recovery === "batch") {
        server.mount(contract.experiments.listExperimentVisualizations, { body: [recovered, b] });
        await act(() => queryClient.refetchQueries({ queryKey, exact: true }));
      } else {
        server.mount(contract.experiments.getExperimentVisualization, { body: recovered });
        await act(async () => {
          await result.current.refetch();
        });
      }
      await waitFor(() => expect(result.current.data).toEqual(recovered));
      expect(screen.getByText(recovered.name)).toBeInTheDocument();
      expect(screen.getByRole("status").textContent).toBe("new,test_table");
      expect(detail.callCount).toBe(1);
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
