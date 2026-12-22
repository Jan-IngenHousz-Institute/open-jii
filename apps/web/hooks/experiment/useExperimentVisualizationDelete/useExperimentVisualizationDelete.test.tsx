import { orpc } from "@/lib/orpc";
import { createVisualization, createVisualizationSummary } from "@/test/factories";
import { server } from "@/test/msw/server";
import { renderHook, waitFor, act } from "@/test/test-utils";
import { QueryClient, useQuery } from "@tanstack/react-query";
import { describe, it, expect, vi } from "vitest";

import { contract } from "@repo/api/contract";

import {
  allExperimentVisualizationsOptions,
  experimentVisualizationIndexOptions,
} from "../useExperimentVisualizationIndex/useExperimentVisualizationIndex";
import { useExperimentVisualizationDelete } from "./useExperimentVisualizationDelete";

describe("useExperimentVisualizationDelete", () => {
  it("sends DELETE request", async () => {
    const spy = server.mount(contract.experiments.deleteExperimentVisualization);

    const { result } = renderHook(() =>
      useExperimentVisualizationDelete({ experimentId: "exp-1" }),
    );

    act(() => {
      result.current.mutate({
        id: "exp-1",
        visualizationId: "viz-1",
      });
    });

    await waitFor(() => {
      expect(spy.called).toBe(true);
      expect(spy.params.id).toBe("exp-1");
      expect(spy.params.visualizationId).toBe("viz-1");
    });
  });

  it("calls onSuccess callback when provided", async () => {
    server.mount(contract.experiments.deleteExperimentVisualization);

    const onSuccess = vi.fn();
    const { result } = renderHook(() =>
      useExperimentVisualizationDelete({ experimentId: "exp-1", onSuccess }),
    );

    act(() => {
      result.current.mutate({
        id: "exp-1",
        visualizationId: "viz-1",
      });
    });

    await waitFor(() => {
      expect(onSuccess).toHaveBeenCalled();
    });
  });

  it("handles error response", async () => {
    server.mount(contract.experiments.deleteExperimentVisualization, { status: 500 });

    const { result } = renderHook(() =>
      useExperimentVisualizationDelete({ experimentId: "exp-1" }),
    );

    act(() => {
      result.current.mutate({
        id: "exp-1",
        visualizationId: "viz-1",
      });
    });

    await waitFor(() => {
      expect(result.current.isError).toBe(true);
    });
  });

  it("rolls back only the failed delete when another chart was deleted in the meantime", async () => {
    const key = orpc.experiments.listExperimentVisualizations.queryKey({ input: { id: "exp-1" } });
    const queryClient = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } });
    const a = createVisualization();
    const b = createVisualization();
    const c = createVisualization();
    queryClient.setQueryData(key, [a, b, c]);
    const held = Promise.withResolvers<void>();
    const first = server.mount(contract.experiments.deleteExperimentVisualization, {
      status: 500,
      unblock: held.promise,
    });
    const { result } = renderHook(
      () => useExperimentVisualizationDelete({ experimentId: "exp-1" }),
      { queryClient },
    );
    const remove = (visualizationId: string) =>
      result.current.mutateAsync({ id: "exp-1", visualizationId });
    await act(async () => {
      const failed = remove(a.id);
      try {
        await waitFor(() => expect(first.called).toBe(true));
        server.mount(contract.experiments.deleteExperimentVisualization, { status: 204 });
        await remove(b.id);
        expect(queryClient.getQueryData(key)).toEqual([c]);
      } finally {
        held.resolve();
        await expect(failed).rejects.toBeDefined();
      }
    });
    expect(queryClient.getQueryData(key)).toEqual([a, c]);
  });

  it.each([204, 404, 500])(
    "keeps both active lists consistent when the first delete returns %i after a sibling refetch",
    async (status) => {
      const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      const summaries = allExperimentVisualizationsOptions("exp-1");
      const full = experimentVisualizationIndexOptions("exp-1");
      const x = createVisualization();
      const y = createVisualization();
      const z = createVisualization();
      const compact = ({ id, name }: typeof x) => createVisualizationSummary({ id, name });
      queryClient.setQueryData(summaries.queryKey, [x, y, z].map(compact));
      queryClient.setQueryData(full.queryKey, [x, y, z]);
      const { result } = renderHook(
        () => {
          const list = useQuery({ ...summaries, retry: false });
          const page = useQuery(full);
          const deletion = useExperimentVisualizationDelete({ experimentId: "exp-1" });
          return { list, page, remove: deletion.mutateAsync };
        },
        { queryClient },
      );

      const held = Promise.withResolvers<void>();
      const first = server.mount(contract.experiments.deleteExperimentVisualization, {
        status,
        unblock: held.promise,
      });
      const changedX = { ...x, name: "Updated X" };
      const changedZ = { ...z, name: "Updated Z" };
      const refreshed = [changedX, changedZ];
      await act(async () => {
        const pending = result.current.remove({ id: "exp-1", visualizationId: x.id });
        try {
          await waitFor(() => expect(first.called).toBe(true));
          server.mount(contract.experiments.deleteExperimentVisualization, { status: 204 });
          server.mount(contract.experiments.listExperimentVisualizationSummaries, {
            body: refreshed.map(compact),
          });
          server.mount(contract.experiments.listExperimentVisualizations, { body: refreshed });
          await result.current.remove({ id: "exp-1", visualizationId: y.id });
          expect.soft(queryClient.getQueryData(full.queryKey)).toEqual([changedZ]);
          expect.soft(queryClient.getQueryData(summaries.queryKey)).toEqual([compact(changedZ)]);
        } finally {
          server.mount(contract.experiments.listExperimentVisualizationSummaries, { status: 500 });
          server.mount(contract.experiments.listExperimentVisualizations, { status: 500 });
          held.resolve();
          if (status === 204) await pending;
          else await expect(pending).rejects.toBeDefined();
        }
      });
      await waitFor(() => {
        expect(result.current.list.isRefetchError).toBe(true);
        expect(result.current.page.isRefetchError).toBe(true);
      });
      const expected = status === 500 ? refreshed : [changedZ];
      expect(result.current.page.data).toEqual(expected);
      expect(result.current.list.data).toEqual(expected.map(compact));
    },
  );

  it("respects a later omission in lists first opened during a failed delete", async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const x = createVisualization();
    const z = createVisualization();
    const summaryX = createVisualizationSummary({ id: x.id });
    const summaryZ = createVisualizationSummary({ id: z.id });
    const held = Promise.withResolvers<void>();
    const deletion = server.mount(contract.experiments.deleteExperimentVisualization, {
      status: 500,
      unblock: held.promise,
    });
    const { result } = renderHook(
      () => useExperimentVisualizationDelete({ experimentId: "exp-1" }),
      { queryClient },
    );
    const pending = result.current.mutateAsync({ id: "exp-1", visualizationId: x.id });
    await waitFor(() => expect(deletion.called).toBe(true));

    server.mount(contract.experiments.listExperimentVisualizationSummaries, {
      body: [summaryX, summaryZ],
    });
    server.mount(contract.experiments.listExperimentVisualizations, { body: [x, z] });
    const { result: lists } = renderHook(
      () => {
        const summaries = useQuery({
          ...allExperimentVisualizationsOptions("exp-1"),
          retry: false,
        });
        const full = useQuery(experimentVisualizationIndexOptions("exp-1"));
        return { summaries, full, failed: summaries.isRefetchError && full.isRefetchError };
      },
      { queryClient },
    );
    try {
      await waitFor(() => {
        expect(lists.current.summaries.data).toEqual([summaryZ]);
        expect(lists.current.full.data).toEqual([z]);
      });
      server.mount(contract.experiments.listExperimentVisualizationSummaries, { body: [summaryZ] });
      server.mount(contract.experiments.listExperimentVisualizations, { body: [z] });
      await act(async () => {
        await Promise.all([lists.current.summaries.refetch(), lists.current.full.refetch()]);
      });
    } finally {
      server.mount(contract.experiments.listExperimentVisualizationSummaries, { status: 500 });
      server.mount(contract.experiments.listExperimentVisualizations, { status: 500 });
      await act(async () => {
        held.resolve();
        await expect(pending).rejects.toBeDefined();
      });
    }
    await waitFor(() => expect(lists.current.failed).toBe(true));
    expect.soft(lists.current.summaries.data).toEqual([summaryZ]);
    expect(lists.current.full.data).toEqual([z]);
  });

  it("discards a list request started during a delete that finishes after confirmation", async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const full = experimentVisualizationIndexOptions("exp-1");
    const x = createVisualization();
    const z = createVisualization();
    const heldDelete = Promise.withResolvers<void>();
    const heldList = Promise.withResolvers<void>();
    const deletion = server.mount(contract.experiments.deleteExperimentVisualization, {
      status: 204,
      unblock: heldDelete.promise,
    });
    const list = server.mount(contract.experiments.listExperimentVisualizations, {
      body: [x, z],
      unblock: heldList.promise,
    });
    const { result } = renderHook(
      () => useExperimentVisualizationDelete({ experimentId: "exp-1" }),
      { queryClient },
    );
    queryClient.setQueryData(full.queryKey, [x, z]);
    await act(async () => {
      const deleting = result.current.mutateAsync({ id: "exp-1", visualizationId: x.id });
      await waitFor(() => expect(deletion.called).toBe(true));
      const loading = queryClient.prefetchQuery({ ...full, staleTime: 0 });
      await waitFor(() => expect(list.called).toBe(true));
      heldDelete.resolve();
      await deleting;
      heldList.resolve();
      await loading;
    });
    expect(queryClient.getQueryData(full.queryKey)).toEqual([z]);
  });

  it("drops the row before the server answers and puts it back when the delete fails", async () => {
    const listKey = orpc.experiments.listExperimentVisualizations.queryKey({
      input: { id: "exp-1" },
    });
    // The seeded list has no observer, so it must outlive the default zero gcTime.
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: false } },
    });
    queryClient.setQueryData(listKey, [
      createVisualization({ id: "viz-1" }),
      createVisualization({ id: "viz-2" }),
    ]);
    server.mount(contract.experiments.deleteExperimentVisualization, { status: 500, delay: 200 });
    const listedIds = () =>
      queryClient.getQueryData<{ id: string }[]>(listKey)?.map((row) => row.id);

    const { result } = renderHook(
      () => useExperimentVisualizationDelete({ experimentId: "exp-1" }),
      { queryClient },
    );
    act(() => {
      result.current.mutate({ id: "exp-1", visualizationId: "viz-1" });
    });

    await waitFor(() => expect(listedIds()).toEqual(["viz-2"]));
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(listedIds()).toEqual(["viz-1", "viz-2"]);
  });
});
