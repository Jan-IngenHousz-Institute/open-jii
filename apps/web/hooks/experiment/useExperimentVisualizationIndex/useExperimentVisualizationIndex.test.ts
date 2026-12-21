import { createVisualization } from "@/test/factories";
import type { SpyCall } from "@/test/msw/mount";
import { server } from "@/test/msw/server";
import { createTestQueryClient, renderHook, waitFor } from "@/test/test-utils";
import { describe, it, expect } from "vitest";

import { contract } from "@repo/api/contract";

import {
  experimentVisualizationIndexOptions,
  useExperimentVisualizationIndex,
  useAllExperimentVisualizations,
} from "./useExperimentVisualizationIndex";

describe("useExperimentVisualizationIndex", () => {
  it("reads the experiment's visualizations as one full page", async () => {
    const visualizations = [
      createVisualization({ experimentId: "exp-1" }),
      createVisualization({ experimentId: "exp-1" }),
    ];
    const spy = server.mount(contract.experiments.listExperimentVisualizations, {
      body: visualizations,
    });

    const { result } = renderHook(() => useExperimentVisualizationIndex("exp-1"));

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toHaveLength(2);
    expect(spy.params.id).toBe("exp-1");
    expect(spy.calls[0]?.query).toMatchObject({ limit: "100", offset: "0" });
  });

  it("loads every linked definition in batches of at most 100", async () => {
    const charts = Array.from({ length: 101 }, () => createVisualization());
    const ids = charts.map((chart) => chart.id);
    const list = server.mount(contract.experiments.listExperimentVisualizations, {
      body: ({ query }: SpyCall) =>
        charts.filter((chart) => query.ids.split(",").includes(chart.id)),
    });
    const queryClient = createTestQueryClient();
    const result = await queryClient.fetchQuery(experimentVisualizationIndexOptions("exp-1", ids));
    expect(list.calls.map((call) => call.query.ids)).toEqual([
      ids.slice(0, 100).join(","),
      ids[100],
    ]);
    expect(result).toEqual(charts);
  });

  it("reads a second page and keeps every chart once when the pages overlap", async () => {
    const charts = Array.from({ length: 1001 }, () => createVisualization());
    const list = server.mount(contract.experiments.listExperimentVisualizationSummaries, {
      body: ({ query }: SpyCall) => (!query.afterId ? charts.slice(0, 1000) : charts.slice(999)),
    });
    const { result } = renderHook(() => useAllExperimentVisualizations("exp-1"));
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(list.calls.map((call) => call.query.afterId)).toEqual([undefined, charts[999].id]);
    expect(result.current.data).toEqual(charts);
  });

  it("stops if an older server repeats the first full page", async () => {
    const charts = Array.from({ length: 1000 }, () => createVisualization());
    const list = server.mount(contract.experiments.listExperimentVisualizationSummaries, {
      body: charts,
    });
    const { result } = renderHook(() => useAllExperimentVisualizations("exp-1"));
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(list.callCount).toBe(2);
    expect(result.current.data).toEqual(charts);
  });
});
