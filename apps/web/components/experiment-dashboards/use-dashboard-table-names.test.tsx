import {
  createFilterWidget,
  createRichTextWidget,
  createTableWidget,
  createVisualization,
  createVisualizationWidget,
} from "@/test/factories";
import { server } from "@/test/msw/server";
import { createTestQueryClient, renderHook, waitFor } from "@/test/test-utils";
import { describe, expect, it } from "vitest";

import { contract } from "@repo/api/contract";

import { useDashboardTableNames } from "./use-dashboard-table-names";

function tableWidget(tableName: string) {
  return createTableWidget({
    config: { tableName, pageSize: 25, showTitle: true, showDescription: true },
  });
}

describe("useDashboardTableNames", () => {
  it("names each table the dashboard's charts and tables read, once", async () => {
    const chart = createVisualization({
      dataConfig: {
        tableName: "macro-1",
        dataSources: [],
        join: {
          tableName: "weather",
          matchColumn: "station",
          primaryTimeColumn: "timestamp",
          secondaryTimeColumn: "timestamp",
          toleranceMinutes: 5,
        },
      },
    });
    server.mount(contract.experiments.listExperimentVisualizations, { body: [chart] });
    const widgets = [
      createVisualizationWidget({
        config: { visualizationId: chart.id, showTitle: true, showDescription: false },
      }),
      tableWidget("raw_data"),
      tableWidget("macro-1"),
      createFilterWidget({ config: { tableName: "upload-1" } }),
      createRichTextWidget(),
    ];

    const { result } = renderHook(() => useDashboardTableNames("exp-1", widgets));

    await waitFor(() => expect(result.current).toEqual(["macro-1", "weather", "raw_data"]));
  });

  it("batches linked charts once even when a widget appears twice", async () => {
    const linked = createVisualization();
    const list = server.mount(contract.experiments.listExperimentVisualizations, {
      body: [linked],
    });
    const detail = server.mount(contract.experiments.getExperimentVisualization, { body: linked });
    const widget = createVisualizationWidget({
      config: { visualizationId: linked.id, showTitle: true, showDescription: false },
    });
    const { result } = renderHook(() => useDashboardTableNames("exp-1", [widget, widget]));
    await waitFor(() => expect(result.current).toEqual([linked.dataConfig.tableName]));
    expect(list.callCount).toBe(1);
    expect(list.calls[0]?.query.ids).toBe(linked.id);
    expect(detail.called).toBe(false);
  });

  it("never widens an unresolved or failed chart lookup to the whole experiment", async () => {
    const queryClient = createTestQueryClient();
    const chart = createVisualization();
    const widget = createVisualizationWidget({
      config: { visualizationId: chart.id, showTitle: true, showDescription: false },
    });
    const held = Promise.withResolvers<void>();
    const batch = server.mount(contract.experiments.listExperimentVisualizations, {
      status: 500,
      unblock: held.promise,
    });
    const { result } = renderHook(() => useDashboardTableNames("exp-1", [widget]), { queryClient });
    await waitFor(() => expect(batch.called).toBe(true));
    expect.soft(result.current).toEqual([]);
    held.resolve();
    await waitFor(() => expect(queryClient.isFetching()).toBe(0));
    expect(result.current).toEqual([]);
  });

  it("names nothing while no widget reads a table", () => {
    const list = server.mount(contract.experiments.listExperimentVisualizations, { body: [] });

    const { result } = renderHook(() =>
      useDashboardTableNames("exp-1", [createRichTextWidget(), createVisualizationWidget()]),
    );

    expect(result.current).toBeUndefined();
    expect(list.called).toBe(false);
  });
});
