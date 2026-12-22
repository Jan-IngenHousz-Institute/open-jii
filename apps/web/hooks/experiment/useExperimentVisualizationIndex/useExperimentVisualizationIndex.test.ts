import { createVisualization, createVisualizationSummary } from "@/test/factories";
import { API_URL } from "@/test/msw/mount";
import type { SpyCall } from "@/test/msw/mount";
import { server } from "@/test/msw/server";
import { createTestQueryClient, renderHook, waitFor } from "@/test/test-utils";
import { http, HttpResponse } from "msw";
import { describe, it, expect } from "vitest";

import { contract } from "@repo/api/contract";

import {
  allExperimentVisualizationsOptions,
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
    const charts = Array.from({ length: 1001 }, () => createVisualizationSummary());
    const list = server.mount(contract.experiments.listExperimentVisualizationSummaries, {
      body: ({ query }: SpyCall) => (!query.afterId ? charts.slice(0, 1000) : charts.slice(999)),
    });
    const { result } = renderHook(() => useAllExperimentVisualizations("exp-1"));
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(list.calls.map((call) => call.query.afterId)).toEqual([undefined, charts[999].id]);
    expect(result.current.data).toEqual(charts);
  });

  it.each([false, true])(
    "restarts once for a stale internal cursor on the first page (repeated: %s)",
    async (repeated) => {
      const charts = [createVisualizationSummary()];
      const cursors: (string | null)[] = [];
      server.use(
        http.get(`${API_URL}/api/v1/experiments/:id/visualization-summaries`, ({ request }) => {
          cursors.push(new URL(request.url).searchParams.get("afterId"));
          return cursors.length === 1 || (repeated && cursors.length === 2)
            ? staleCursor()
            : HttpResponse.json(charts);
        }),
      );
      const lookup = createTestQueryClient().fetchQuery(
        allExperimentVisualizationsOptions("exp-1"),
      );
      if (repeated) await expect(lookup).rejects.toMatchObject({ status: 409 });
      else await expect(lookup).resolves.toEqual(charts);
      expect(cursors).toEqual([null, null]);
    },
  );

  it("discards the partial list and restarts once when the last chart of a page disappears", async () => {
    const charts = Array.from({ length: 1001 }, () => createVisualizationSummary());
    const remaining = [...charts.slice(0, 999), charts[1000]];
    const cursors: (string | null)[] = [];
    server.use(
      http.get(`${API_URL}/api/v1/experiments/:id/visualization-summaries`, ({ request }) => {
        const cursor = new URL(request.url).searchParams.get("afterId");
        cursors.push(cursor);
        if (cursor === charts[999].id) return staleCursor();
        if (cursor) return HttpResponse.json([]);
        return HttpResponse.json(cursors.length === 1 ? charts.slice(0, 1000) : remaining);
      }),
    );
    const result = await createTestQueryClient().fetchQuery(
      allExperimentVisualizationsOptions("exp-1"),
    );
    expect(cursors).toEqual([null, charts[999].id, null, charts[1000].id]);
    expect(result).toEqual(remaining);
  });

  it("fails instead of returning partial data if the cursor disappears again", async () => {
    const charts = Array.from({ length: 1000 }, () => createVisualizationSummary());
    let calls = 0;
    server.use(
      http.get(`${API_URL}/api/v1/experiments/:id/visualization-summaries`, ({ request }) => {
        calls++;
        if (calls > 4) return HttpResponse.json([]);
        return new URL(request.url).searchParams.has("afterId")
          ? staleCursor()
          : HttpResponse.json(charts);
      }),
    );
    const client = createTestQueryClient();
    await expect(
      client.fetchQuery(allExperimentVisualizationsOptions("exp-1")),
    ).rejects.toMatchObject({ status: 409 });
    expect(calls).toBe(4);
  });

  it("stops if an older server repeats the first full page", async () => {
    const charts = Array.from({ length: 1000 }, () => createVisualizationSummary());
    const list = server.mount(contract.experiments.listExperimentVisualizationSummaries, {
      body: charts,
    });
    const { result } = renderHook(() => useAllExperimentVisualizations("exp-1"));
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(list.callCount).toBe(2);
    expect(result.current.data).toEqual(charts);
  });
});

function staleCursor() {
  return HttpResponse.json(
    {
      defined: true,
      code: "CONFLICT",
      message: "Restart the list",
      data: { code: "STALE_LIST_CURSOR" },
    },
    { status: 409 },
  );
}
