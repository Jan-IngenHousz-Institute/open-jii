import type { ChartFormValues } from "@/components/experiment-visualizations/charts/chart-config";
import { useVisualizationAutosave } from "@/components/experiment-visualizations/workspace/hooks/use-visualization-autosave";
import {
  AutosaveStatusProvider,
  useReportAutosaveStatus,
} from "@/components/shared/autosave/autosave-status-context";
import { orpc } from "@/lib/orpc";
import { createVisualization, createVisualizationSummary } from "@/test/factories";
import type { SpyCall } from "@/test/msw/mount";
import { server } from "@/test/msw/server";
import {
  act,
  createTestQueryClient,
  renderHook,
  render,
  screen,
  userEvent,
  waitFor,
} from "@/test/test-utils";
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { useState } from "react";
import type { ReactNode } from "react";
import { useForm } from "react-hook-form";
import { describe, expect, it } from "vitest";

import { contract } from "@repo/api/contract";

import { useExperimentVisualizationDelete } from "../useExperimentVisualizationDelete/useExperimentVisualizationDelete";
import { allExperimentVisualizationsOptions } from "../useExperimentVisualizationIndex/useExperimentVisualizationIndex";
import { useExperimentVisualizationDuplicate } from "./useExperimentVisualizationDuplicate";

const source = createVisualization({
  id: "source",
  name: "Growth",
  description: "A saved chart",
  config: { showLegend: false, xAxisTitle: "Days", custom: { color: "red" } },
  dataConfig: {
    tableName: "measurements",
    dataSources: [{ tableName: "measurements", columnName: "height", role: "y" }],
    filters: [{ column: "height", operator: "greater_than", value: 10 }],
  },
});

function mountSource() {
  server.mount(contract.experiments.getExperimentVisualization, { body: source });
  server.mount(contract.experiments.listExperimentVisualizationSummaries, { body: [source] });
}

describe("useExperimentVisualizationDuplicate", () => {
  it("copies every saved setting and checks names beyond the first page", async () => {
    server.mount(contract.experiments.getExperimentVisualization, { body: source });
    const firstPage = Array.from({ length: 1000 }, () => createVisualization());
    const list = server.mount(contract.experiments.listExperimentVisualizationSummaries, {
      body: ({ query }: SpyCall) =>
        !query.afterId ? firstPage : [createVisualization({ name: "Growth (copy)" })],
    });
    const created = createVisualization({ name: "Growth (copy) 2" });
    const create = server.mount(contract.experiments.createExperimentVisualization, {
      body: created,
    });
    const { result } = renderHook(() => useExperimentVisualizationDuplicate("exp-1", source.id));
    await act(async () => {
      expect(await result.current.duplicate()).toEqual(created);
    });
    expect(list.calls.map((call) => call.query.afterId)).toEqual([undefined, firstPage[999].id]);
    expect(create.callCount).toBe(1);
    expect(create.body).toEqual({
      name: "Growth (copy) 2",
      description: source.description,
      chartFamily: source.chartFamily,
      chartType: source.chartType,
      config: source.config,
      dataConfig: source.dataConfig,
    });
  });

  it.each([
    { warm: false, observed: false },
    { warm: true, observed: false },
    { warm: false, observed: true },
    { warm: true, observed: true },
  ])(
    "keeps the fresh name check when another chart is deleted (warm: $warm, observed: $observed)",
    async ({ warm, observed }) => {
      const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      const summaries = allExperimentVisualizationsOptions("exp-1");
      const original = createVisualizationSummary({ id: source.id, name: source.name });
      const names = [original, createVisualizationSummary({ name: "Growth (copy)" })];
      if (warm) queryClient.setQueryData(summaries.queryKey, [original]);
      const heldDelete = Promise.withResolvers<void>();
      const heldNames = Promise.withResolvers<void>();
      const deletion = server.mount(contract.experiments.deleteExperimentVisualization, {
        status: 204,
        unblock: heldDelete.promise,
      });
      server.mount(contract.experiments.getExperimentVisualization, { body: source });
      const lookup = server.mount(contract.experiments.listExperimentVisualizationSummaries, {
        body: names,
        unblock: heldNames.promise,
      });
      const create = server.mount(contract.experiments.createExperimentVisualization, {
        body: createVisualization({ name: "Growth (copy) 2" }),
      });
      const { result } = renderHook(
        () => ({
          remove: useExperimentVisualizationDelete({ experimentId: "exp-1" }).mutateAsync,
          copy: useExperimentVisualizationDuplicate("exp-1", source.id).duplicate,
        }),
        { queryClient },
      );
      const deleting = result.current.remove({ id: "exp-1", visualizationId: "other" });
      await waitFor(() => expect(deletion.called).toBe(true));
      let copying: ReturnType<typeof result.current.copy> | undefined;
      act(() => {
        copying = result.current.copy();
      });
      await waitFor(() => expect(lookup.called).toBe(true));
      server.mount(contract.experiments.listExperimentVisualizationSummaries, { body: names });
      const observer = new QueryObserver(queryClient, summaries);
      const unsubscribe = observed ? observer.subscribe(() => undefined) : undefined;
      await act(async () => {
        try {
          heldDelete.resolve();
          await deleting;
        } finally {
          heldNames.resolve();
          await copying;
          unsubscribe?.();
        }
      });
      expect(create.callCount).toBe(1);
      expect(create.body).toMatchObject({ name: "Growth (copy) 2" });
    },
  );

  it("duplicates the newer chart when the source read returns an older version", async () => {
    mountSource();
    const client = createTestQueryClient();
    client.setQueryDefaults(orpc.experiments.getExperimentVisualization.key(), {
      gcTime: Infinity,
    });
    const key = orpc.experiments.getExperimentVisualization.queryKey({
      input: { id: source.experimentId, visualizationId: source.id },
    });
    const latest = { ...source, name: "Latest", updatedAt: "2025-01-01T00:00:00Z" };
    const create = server.mount(contract.experiments.createExperimentVisualization, {
      body: source,
    });
    const { result } = renderHook(
      () => useExperimentVisualizationDuplicate(source.experimentId, source.id),
      { queryClient: client },
    );
    client.setQueryData(key, latest);
    await act(async () => {
      await result.current.duplicate();
    });
    expect(create.body).toMatchObject({ name: "Latest (copy)" });
  });

  it("blocks a second click while the saved source is being fetched", async () => {
    const { promise, resolve } = Promise.withResolvers<void>();
    mountSource();
    const fetchSource = server.mount(contract.experiments.getExperimentVisualization, {
      body: source,
      unblock: promise,
    });
    const create = server.mount(contract.experiments.createExperimentVisualization, {
      body: source,
    });
    const { result } = renderHook(() => useExperimentVisualizationDuplicate("exp-1", source.id));
    let pending: ReturnType<typeof result.current.duplicate> | undefined;
    act(() => {
      pending = result.current.duplicate();
    });
    await waitFor(() => expect(fetchSource.called).toBe(true));
    await act(async () => {
      await result.current.duplicate();
    });
    await act(async () => {
      resolve();
      await pending;
    });
    expect(create.callCount).toBe(1);
  });

  it("can retry a failed create without changing the source", async () => {
    mountSource();
    server.mount(contract.experiments.createExperimentVisualization, { status: 500 });
    const { result } = renderHook(() => useExperimentVisualizationDuplicate("exp-1", source.id));
    await act(async () => {
      expect(await result.current.duplicate()).toBeUndefined();
    });
    expect(result.current.disabled).toBe(false);
    const create = server.mount(contract.experiments.createExperimentVisualization, {
      body: source,
    });
    await act(async () => {
      expect(await result.current.duplicate()).toEqual(source);
    });
    expect(create.callCount).toBe(1);
    expect(source.name).toBe("Growth");
  });

  it("waits for unsaved edits even when the latest report is from an idle dashboard", () => {
    function Reports({ children }: { children: ReactNode }) {
      return (
        <AutosaveStatusProvider>
          <ChartReport />
          <DashboardReport />
          {children}
        </AutosaveStatusProvider>
      );
    }
    function ChartReport() {
      useReportAutosaveStatus({ status: "dirty", hasUnsavedChanges: true, error: null });
      return null;
    }
    function DashboardReport() {
      useReportAutosaveStatus({ status: "idle", error: null });
      return null;
    }
    function Action() {
      const { disabled } = useExperimentVisualizationDuplicate("exp-1", source.id);
      return <button disabled={disabled}>Duplicate</button>;
    }
    render(
      <Reports>
        <Action />
      </Reports>,
    );
    expect(screen.getByRole("button", { name: /^Duplicate$/u })).toBeDisabled();
  });
  it("waits for a real chart autosave, including a save that outlives the inspector", async () => {
    const user = userEvent.setup();
    const { promise, resolve } = Promise.withResolvers<void>();
    const saved = { ...source, name: "Updated growth" };
    const update = server.mount(contract.experiments.updateExperimentVisualization, {
      body: saved,
      unblock: promise,
    });
    server.mount(contract.experiments.getExperimentVisualization, { body: saved });
    server.mount(contract.experiments.listExperimentVisualizationSummaries, { body: [saved] });
    const create = server.mount(contract.experiments.createExperimentVisualization, {
      body: saved,
    });
    function ChartEditor() {
      const form = useForm<ChartFormValues>({
        defaultValues: {
          name: source.name,
          description: source.description ?? "",
          chartFamily: source.chartFamily,
          chartType: source.chartType,
          config: source.config ?? {},
          dataConfig: source.dataConfig,
        },
      });
      useVisualizationAutosave({ form, experimentId: "exp-1", visualizationId: source.id });
      return (
        <button onClick={() => form.setValue("name", saved.name, { shouldDirty: true })}>
          Rename
        </button>
      );
    }
    function OtherCopyActions() {
      const otherChart = useExperimentVisualizationDuplicate("exp-1", "other");
      const otherExperiment = useExperimentVisualizationDuplicate("exp-2", source.id);
      return (
        <>
          <button disabled={otherChart.disabled}>Duplicate other chart</button>
          <button disabled={otherExperiment.disabled}>Duplicate in other experiment</button>
        </>
      );
    }
    function Workspace() {
      const [open, setOpen] = useState(true);
      const { duplicate, disabled } = useExperimentVisualizationDuplicate("exp-1", source.id);
      return (
        <>
          {open && <ChartEditor />}
          <button onClick={() => setOpen(false)}>Close inspector</button>
          <button disabled={disabled} onClick={() => void duplicate()}>
            Duplicate
          </button>
        </>
      );
    }
    render(
      <>
        <AutosaveStatusProvider>
          <Workspace />
        </AutosaveStatusProvider>
        <OtherCopyActions />
      </>,
    );
    await user.click(screen.getByRole("button", { name: "Rename" }));
    expect(screen.getByRole("button", { name: /^Duplicate$/u })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Close inspector" }));
    await waitFor(() => expect(update.called).toBe(true));
    expect(screen.getByRole("button", { name: /^Duplicate$/u })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Duplicate other chart" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Duplicate in other experiment" })).toBeEnabled();
    resolve();
    await waitFor(() => expect(screen.getByRole("button", { name: /^Duplicate$/u })).toBeEnabled());
    await user.click(screen.getByRole("button", { name: /^Duplicate$/u }));
    await waitFor(() => expect(create.body).toMatchObject({ name: "Updated growth (copy)" }));
  });

  it.each([
    ["a".repeat(255), "a".repeat(248)],
    ["a".repeat(247) + "🌱" + "a".repeat(6), "a".repeat(247)],
    ["a".repeat(246) + "🌱" + "a".repeat(7), "a".repeat(246) + "🌱"],
  ])("keeps a maximum-length chart name within the create limit (%#)", async (longName, prefix) => {
    server.mount(contract.experiments.getExperimentVisualization, {
      body: { ...source, name: longName },
    });
    server.mount(contract.experiments.listExperimentVisualizationSummaries, { body: [] });
    const create = server.mount(contract.experiments.createExperimentVisualization, {
      body: source,
    });
    const { result } = renderHook(() => useExperimentVisualizationDuplicate("exp-1", source.id));
    await act(async () => {
      await result.current.duplicate();
    });
    expect(create.body).toMatchObject({ name: `${prefix} (copy)` });
  });
});
