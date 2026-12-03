import { useExperimentData } from "@/hooks/experiment/useExperimentData/useExperimentData";
import { createExperimentDataTable } from "@/test/factories";
import { server } from "@/test/msw/server";
import { renderHook, waitFor, act } from "@/test/test-utils";
import { describe, it, expect } from "vitest";

import { contract } from "@repo/api/contract";
import { WellKnownColumnTypes } from "@repo/api/domains/experiment/data/experiment-data.schema";

import { useExperimentAnnotationDelete } from "./useExperimentAnnotationDelete";

describe("useExperimentAnnotationDelete", () => {
  it("sends DELETE request", async () => {
    const spy = server.mount(contract.experiments.deleteAnnotation, {
      body: { rowsAffected: 1 },
    });

    const { result } = renderHook(() => useExperimentAnnotationDelete());

    act(() => {
      result.current.mutate({
        id: "exp-1",
        annotationId: "ann-1",
      });
    });

    await waitFor(() => expect(spy.called).toBe(true));
  });

  it("sends correct params", async () => {
    const spy = server.mount(contract.experiments.deleteAnnotation, {
      body: { rowsAffected: 1 },
    });

    const { result } = renderHook(() => useExperimentAnnotationDelete());

    act(() => {
      result.current.mutate({
        id: "exp-42",
        annotationId: "ann-99",
      });
    });

    await waitFor(() => {
      expect(spy.params.id).toBe("exp-42");
      expect(spy.params.annotationId).toBe("ann-99");
    });
  });

  it("takes the note off the row a page shows while it deletes", async () => {
    const note = { id: "ann-1", rowId: "row-1", type: "comment", content: { text: "Old note" } };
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
            rows: [{ id: "row-1", annotations: JSON.stringify([note]) }],
            totalRows: 1,
            truncated: false,
          },
        }),
      ],
    });
    server.mount(contract.experiments.deleteAnnotation, { delay: "infinite" });
    const { result } = renderHook(() => ({
      page: useExperimentData({
        experimentId: "exp-1",
        tableName: "measurements",
        page: 1,
        pageSize: 10,
      }),
      remove: useExperimentAnnotationDelete(),
    }));
    await waitFor(() =>
      expect(String(result.current.page.tableRows?.[0]?.annotations)).toContain("Old note"),
    );

    act(() => {
      result.current.remove.mutate({ id: "exp-1", annotationId: "ann-1" });
    });

    await waitFor(() => expect(result.current.page.tableRows?.[0]?.annotations).toBe("[]"));
  });

  it("handles error", async () => {
    server.mount(contract.experiments.deleteAnnotation, { status: 404 });

    const { result } = renderHook(() => useExperimentAnnotationDelete());

    act(() => {
      result.current.mutate({
        id: "exp-1",
        annotationId: "ann-1",
      });
    });

    await waitFor(() => expect(result.current.isError).toBe(true));
  });
});
