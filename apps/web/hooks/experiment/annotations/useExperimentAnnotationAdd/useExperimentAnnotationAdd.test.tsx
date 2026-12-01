import { useExperimentData } from "@/hooks/experiment/useExperimentData/useExperimentData";
import { createExperimentDataTable } from "@/test/factories";
import { server } from "@/test/msw/server";
import { renderHook, waitFor, act } from "@/test/test-utils";
import { describe, it, expect } from "vitest";

import { contract } from "@repo/api/contract";
import { WellKnownColumnTypes } from "@repo/api/domains/experiment/data/experiment-data.schema";

import { useExperimentAnnotationAdd } from "./useExperimentAnnotationAdd";

describe("useExperimentAnnotationAdd", () => {
  it("sends POST request", async () => {
    const spy = server.mount(contract.experiments.addAnnotation, {
      body: { rowsAffected: 1 },
    });

    const { result } = renderHook(() => useExperimentAnnotationAdd());

    act(() => {
      result.current.mutate({
        id: "exp-1",
        tableName: "measurements",
        rowId: "row-1",
        annotation: { type: "comment", content: { type: "comment", text: "Test note" } },
      });
    });

    await waitFor(() => expect(spy.called).toBe(true));
  });

  it("sends correct params and body", async () => {
    const spy = server.mount(contract.experiments.addAnnotation, {
      body: { rowsAffected: 1 },
    });

    const { result } = renderHook(() => useExperimentAnnotationAdd());

    act(() => {
      result.current.mutate({
        id: "exp-42",
        tableName: "results",
        rowId: "row-99",
        annotation: { type: "flag", content: { type: "flag", flagType: "outlier" } },
      });
    });

    await waitFor(() => {
      expect(spy.params.id).toBe("exp-42");
      expect(spy.body).toMatchObject({
        tableName: "results",
        rowId: "row-99",
        annotation: { type: "flag", content: { type: "flag", flagType: "outlier" } },
      });
    });
  });

  it("shows the note on the row a page shows while it saves, and restores the row if it fails", async () => {
    server.mount(contract.experiments.queryExperimentData, {
      body: [
        createExperimentDataTable({
          name: "measurements",
          data: {
            columns: [
              { name: "id", type_name: "STRING", type_text: "STRING" },
              {
                name: "annotations",
                type_name: "ARRAY",
                type_text: WellKnownColumnTypes.ANNOTATIONS,
              },
            ],
            rows: [{ id: "row-1", annotations: "[]" }],
            totalRows: 1,
            truncated: false,
          },
        }),
      ],
    });
    let fail: () => void = () => undefined;
    server.mount(contract.experiments.addAnnotation, {
      status: 400,
      unblock: new Promise<void>((resolve) => {
        fail = resolve;
      }),
    });
    const { result } = renderHook(() => ({
      page: useExperimentData({
        experimentId: "exp-1",
        tableName: "measurements",
        page: 1,
        pageSize: 10,
      }),
      add: useExperimentAnnotationAdd(),
    }));
    await waitFor(() => expect(result.current.page.tableRows).toHaveLength(1));

    act(() => {
      result.current.add.mutate({
        id: "exp-1",
        tableName: "measurements",
        rowId: "row-1",
        annotation: { type: "comment", content: { type: "comment", text: "Test note" } },
      });
    });

    await waitFor(() =>
      expect(String(result.current.page.tableRows?.[0]?.annotations)).toContain("Test note"),
    );
    act(() => fail());
    await waitFor(() => expect(result.current.page.tableRows?.[0]?.annotations).toBe("[]"));
  });

  it("handles error", async () => {
    server.mount(contract.experiments.addAnnotation, { status: 400 });

    const { result } = renderHook(() => useExperimentAnnotationAdd());

    act(() => {
      result.current.mutate({
        id: "exp-1",
        tableName: "measurements",
        rowId: "row-1",
        annotation: { type: "comment", content: { type: "comment", text: "Test" } },
      });
    });

    await waitFor(() => expect(result.current.isError).toBe(true));
  });
});
