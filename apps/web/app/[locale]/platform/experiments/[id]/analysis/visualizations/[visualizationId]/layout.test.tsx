import {
  getChartTypeDef,
  listChartTypes,
} from "@/components/experiment-visualizations/charts/chart-registry";
import type { ChartTypeDef } from "@/components/experiment-visualizations/charts/types";
import { VisualizationWorkspace } from "@/components/experiment-visualizations/workspace/visualization-workspace";
import {
  createExperimentAccess,
  createExperimentDataTable,
  createExperimentTable,
  createSession,
  createVisualization,
} from "@/test/factories";
import { server } from "@/test/msw/server";
import { act, fireEvent, render, screen, userEvent, waitFor } from "@/test/test-utils";
import { QueryClient } from "@tanstack/react-query";
import { redirect, useParams } from "next/navigation";
import { StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { contract } from "@repo/api/contract";
import type { ExperimentVisualization } from "@repo/api/domains/experiment/visualizations/experiment-visualizations.schema";
import { useSession } from "@repo/auth/client";
import { toast } from "@repo/ui/hooks/use-toast";

import VisualizationLayout from "./layout";

vi.mock("@/components/charts/plotly-chart", async (importOriginal) => {
  const actual: Record<string, unknown> = await importOriginal();
  return { ...actual, PlotlyChart: () => null };
});

// Past useAutosave's 1s debounce.
const AUTOSAVE_WINDOW_MS = 2000;

/** Every source bound to a real column, so the shelves render their per-series controls. */
function visualizationFor(def: ChartTypeDef) {
  const dataConfig = def.defaultDataConfig("readings");
  return createVisualization({
    id: "viz-1",
    experimentId: "exp-1",
    chartFamily: def.family,
    chartType: def.type,
    config: def.defaultConfig(),
    dataConfig: {
      ...dataConfig,
      dataSources: dataConfig.dataSources.map((source) => ({
        ...source,
        columnName: source.role === "x" ? "time" : "value",
      })),
    },
  });
}

/** Coloured by a text column with no colour mode stored, as a chart authored through the API arrives. */
function colouredByText(def: ChartTypeDef): ExperimentVisualization {
  const { colorMode: _unset, ...config } = def.defaultConfig();
  const visualization = visualizationFor(def);
  return {
    ...visualization,
    config,
    dataConfig: {
      ...visualization.dataConfig,
      dataSources: [
        ...visualization.dataConfig.dataSources,
        { tableName: "readings", columnName: "genotype", role: "color" },
      ],
    },
  };
}

function mountEndpoints(
  def: ChartTypeDef,
  {
    isAdmin,
    visualization = visualizationFor(def),
  }: { isAdmin: boolean; visualization?: ExperimentVisualization },
) {
  server.mount(contract.experiments.getExperimentVisualization, { body: visualization });
  server.mount(contract.experiments.getExperimentAccess, {
    body: createExperimentAccess({ isAdmin }),
  });
  server.mount(contract.experiments.getExperimentTables, {
    body: [createExperimentTable({ identifier: "readings", displayName: "readings" })],
  });
  const table = createExperimentDataTable({
    name: "readings",
    data: {
      columns: [
        { name: "time", type_name: "DOUBLE", type_text: "DOUBLE" },
        { name: "value", type_name: "DOUBLE", type_text: "DOUBLE" },
        { name: "genotype", type_name: "STRING", type_text: "STRING" },
      ],
      rows: [
        { time: 1, value: 10, genotype: "WT" },
        { time: 2, value: 20, genotype: "mut" },
      ],
      totalRows: 2,
      truncated: false,
    },
  });
  server.mount(contract.experiments.getExperimentTableColumns, {
    body: { columns: table.data?.columns ?? [] },
  });
  const data = server.mount(contract.experiments.queryExperimentData, { body: [table] });
  const update = server.mount(contract.experiments.updateExperimentVisualization, {
    body: visualization,
  });
  return { data, update };
}

// StrictMode replays mount effects, so a value written while the editor mounts
// reaches autosave here, as any later form update would carry it in production.
function renderEditor(queryClient?: QueryClient) {
  return render(
    <StrictMode>
      <VisualizationLayout>
        <VisualizationWorkspace experimentId="exp-1" visualizationId="viz-1" />
      </VisualizationLayout>
    </StrictMode>,
    { queryClient },
  );
}

describe("VisualizationLayout archive links", () => {
  beforeEach(() => {
    vi.mocked(useParams).mockReturnValue({ id: "exp-1", visualizationId: "viz-1" });
  });

  it("redirects an existing figure link to the archived chart for a reader", async () => {
    server.mount(contract.experiments.getExperimentAccess, {
      body: createExperimentAccess({
        isAdmin: false,
        experiment: { id: "exp-1", status: "archived" },
      }),
    });
    server.mount(contract.experiments.getExperimentVisualization, {
      body: visualizationFor(getChartTypeDef("line")),
    });

    render(<VisualizationLayout>Editor</VisualizationLayout>);

    await waitFor(() =>
      expect(redirect).toHaveBeenCalledWith(
        "/en-US/platform/experiments-archive/exp-1/analysis/visualizations/viz-1",
      ),
    );
    expect(screen.queryByText("Editor")).not.toBeInTheDocument();
  });

  it("does not redirect a reader without experiment access", async () => {
    server.mount(contract.experiments.getExperimentAccess, { status: 403 });
    server.mount(contract.experiments.getExperimentVisualization, { status: 403 });

    render(<VisualizationLayout>Editor</VisualizationLayout>);

    await screen.findByRole("alert");
    expect(redirect).not.toHaveBeenCalled();
  });
});

async function switchToScatter() {
  const user = userEvent.setup({ advanceTimers: (ms) => vi.advanceTimersByTime(ms) });
  await user.click(await screen.findByRole("button", { name: /workspace\.charts\.pickerLabel/ }));
  await user.click(
    await screen.findByRole("button", { name: /workspace\.charts\.types\.scatter/ }),
  );
  await user.click(await screen.findByRole("button", { name: "workspace.charts.switchConfirm" }));
}

describe("VisualizationLayout autosave", () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.mocked(useParams).mockReturnValue({ id: "exp-1", visualizationId: "viz-1" });
  });

  afterEach(() => {
    vi.mocked(useSession).mockReset();
    vi.useRealTimers();
  });

  it.each(listChartTypes().map((def) => [def.type, def] as const))(
    "does not save when a %s chart opens",
    async (_type, def) => {
      const { data, update } = mountEndpoints(def, { isAdmin: true });

      renderEditor();
      await waitFor(() => expect(data.called).toBe(true));
      await act(() => vi.advanceTimersByTimeAsync(AUTOSAVE_WINDOW_MS));

      expect(update.called).toBe(false);
    },
  );

  it.each(["line", "scatter"] as const)(
    "does not save when a %s chart coloured by a text column opens",
    async (type) => {
      const def = getChartTypeDef(type);
      const { data, update } = mountEndpoints(def, {
        isAdmin: true,
        visualization: colouredByText(def),
      });

      renderEditor();
      await waitFor(() => expect(data.called).toBe(true));
      await act(() => vi.advanceTimersByTimeAsync(AUTOSAVE_WINDOW_MS));

      expect(update.called).toBe(false);
    },
  );

  it("does not save when the style tab opens", async () => {
    const { data, update } = mountEndpoints(getChartTypeDef("line"), { isAdmin: true });
    const user = userEvent.setup({ advanceTimers: (ms) => vi.advanceTimersByTime(ms) });

    renderEditor();
    await waitFor(() => expect(data.called).toBe(true));
    await user.click(await screen.findByRole("tab", { name: /workspace\.inspector\.tabs\.style/ }));
    await act(() => vi.advanceTimersByTimeAsync(AUTOSAVE_WINDOW_MS));

    expect(update.called).toBe(false);
  });

  it("saves an admin's edit", async () => {
    const { update } = mountEndpoints(getChartTypeDef("line"), { isAdmin: true });

    renderEditor();
    await switchToScatter();
    await act(() => vi.advanceTimersByTimeAsync(AUTOSAVE_WINDOW_MS));

    await waitFor(() => expect(update.called).toBe(true));
  });

  function renderCreatorEditor() {
    vi.mocked(useSession).mockReturnValue({
      data: createSession({ user: { id: "user-1" } }),
      isPending: false,
    } as never);
    mountEndpoints(getChartTypeDef("line"), { isAdmin: true });
    const user = userEvent.setup({ advanceTimers: (ms) => vi.advanceTimersByTime(ms) });
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { router, unmount } = renderEditor(queryClient);

    async function openDeleteDialog() {
      const menu = await screen.findByRole("button", { name: "ui.actions.title" });
      await act(async () => {
        fireEvent.keyDown(menu, { key: "Enter" });
        // Flush the dropdown's deferred focus change before selecting Delete.
        await vi.advanceTimersByTimeAsync(0);
      });
      await user.click(await screen.findByText("workspace.detailsSidebar.deleteVisualization"));
      return screen.findByRole("button", { name: "workspace.detailsSidebar.deleteConfirm" });
    }

    return { user, router, openDeleteDialog, unmount, queryClient };
  }

  it("returns to the experiment when another editor already deleted the chart", async () => {
    const { router, openDeleteDialog } = renderCreatorEditor();
    const deletion = server.mount(contract.experiments.deleteExperimentVisualization, {
      status: 404,
    });
    const confirm = await openDeleteDialog();
    await act(async () => {
      fireEvent.click(confirm);
      await vi.advanceTimersByTimeAsync(0);
    });
    await waitFor(() => expect(confirm).not.toBeInTheDocument());
    expect(deletion.called).toBe(true);
    expect(router.push).toHaveBeenCalledWith("/en-US/platform/experiments/exp-1");
    expect(router.push).toHaveBeenCalledTimes(1);
  });

  it.each([204, 404])(
    "stays on the new page when a delete returns %i after leaving the editor",
    async (status) => {
      const { user, router, openDeleteDialog, unmount, queryClient } = renderCreatorEditor();
      const held = Promise.withResolvers<void>();
      const deletion = server.mount(contract.experiments.deleteExperimentVisualization, {
        status,
        unblock: held.promise,
      });
      await user.click(await openDeleteDialog());
      try {
        await waitFor(() => expect(deletion.called).toBe(true));
        unmount();
      } finally {
        held.resolve();
      }

      await waitFor(() => expect(queryClient.isMutating()).toBe(0));
      expect(router.push).not.toHaveBeenCalled();
    },
  );

  it("keeps an unsaved description and the dialog through a failed delete, then navigates on retry", async () => {
    const { user, router, openDeleteDialog } = renderCreatorEditor();
    server.mount(contract.experiments.updateExperimentVisualization, { status: 500 });
    const held = Promise.withResolvers<void>();
    const deletion = server.mount(contract.experiments.deleteExperimentVisualization, {
      status: 500,
      unblock: held.promise,
    });
    const description = await screen.findByRole("textbox", {
      name: "workspace.layout.descriptionTitle",
    });
    await user.clear(description);
    await user.type(description, "Unsaved draft");
    await act(() => vi.advanceTimersByTimeAsync(AUTOSAVE_WINDOW_MS));
    await screen.findByText("autosave.failed");

    const confirm = await openDeleteDialog();
    await user.click(confirm);
    try {
      await waitFor(() => expect(deletion.called).toBe(true));
      expect(description).toBeInTheDocument();
      expect(confirm).toBeInTheDocument();
      expect(confirm).toBeDisabled();
    } finally {
      held.resolve();
    }

    await waitFor(() =>
      expect(toast).toHaveBeenCalledWith(
        expect.objectContaining({
          title: "workspace.detailsSidebar.deleteVisualization",
          variant: "destructive",
        }),
      ),
    );
    expect(router.push).not.toHaveBeenCalled();
    expect(description).toBeInTheDocument();
    expect(description).toHaveValue("Unsaved draft");
    expect(confirm).toBeEnabled();

    server.mount(contract.experiments.deleteExperimentVisualization, { status: 204 });
    await act(async () => {
      fireEvent.click(confirm);
      await vi.advanceTimersByTimeAsync(0);
    });
    await waitFor(() =>
      expect(router.push).toHaveBeenCalledWith("/en-US/platform/experiments/exp-1"),
    );
  });

  it("never saves, or reports a save state, for a viewer's edit", async () => {
    const { update } = mountEndpoints(getChartTypeDef("line"), { isAdmin: false });

    renderEditor();
    await switchToScatter();
    await act(() => vi.advanceTimersByTimeAsync(AUTOSAVE_WINDOW_MS));

    expect(update.called).toBe(false);
    expect(screen.queryByText("autosave.saved")).not.toBeInTheDocument();
    expect(screen.queryByText("autosave.saving")).not.toBeInTheDocument();
  });
});
