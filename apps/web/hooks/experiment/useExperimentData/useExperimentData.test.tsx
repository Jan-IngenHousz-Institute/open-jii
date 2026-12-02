import { createExperimentDataTable } from "@/test/factories";
import { server } from "@/test/msw/server";
import { createTestQueryClient, renderHook, waitFor } from "@/test/test-utils";
import { afterEach, describe, it, expect, vi } from "vitest";

import { contract } from "@repo/api/contract";
import { zExperimentDataReadBody } from "@repo/api/domains/experiment/data/experiment-data.schema";
import type {
  ExperimentData,
  ExperimentDataColumn,
} from "@repo/api/domains/experiment/data/experiment-data.schema";
import type { ExperimentDataResponse } from "@repo/api/domains/experiment/data/experiment-data.schema";

import type { UseExperimentDataParams } from "./useExperimentData";
import { useExperimentData } from "./useExperimentData";

describe("useExperimentData", () => {
  it("refetches a saved relative filter on a return visit using the same query key", async () => {
    const spy = server.mount(contract.experiments.queryExperimentData, {
      body: [createExperimentDataTable()],
    });
    const client = createTestQueryClient();
    client.setDefaultOptions({ queries: { gcTime: Infinity, retry: false } });
    const useRead = () =>
      useExperimentData({
        experimentId: "exp-1",
        tableName: "raw_data",
        page: 1,
        pageSize: 10,
        filters: [{ column: "timestamp", operator: "between", value: { last: 24, unit: "hours" } }],
      });
    const first = renderHook(useRead, { queryClient: client });
    await waitFor(() => expect(first.result.current.tableRows).toBeDefined());
    first.unmount();
    const second = renderHook(useRead, { queryClient: client });
    await waitFor(() => expect(spy.callCount).toBe(2));
    expect(zExperimentDataReadBody.parse(spy.calls[1]?.body).filters).toEqual([
      { column: "timestamp", operator: "between", value: { last: 24, unit: "hours" } },
    ]);
    expect(client.getQueryCache().getAll()).toHaveLength(1);
    second.unmount();
    client.clear();
  });

  it("sends its page by POST, with only the experiment id in the URL", async () => {
    const spy = server.mount(contract.experiments.queryExperimentData, {
      body: [createExperimentDataTable()],
    });

    renderHook(() =>
      useExperimentData({
        experimentId: "exp-1",
        tableName: "raw_data",
        page: 2,
        pageSize: 10,
        orderBy: "timestamp",
        orderDirection: "DESC",
      }),
    );

    await waitFor(() => expect(spy.called).toBe(true));
    const url = new URL(spy.url);
    expect(url.pathname).toBe("/api/v1/experiments/exp-1/data/query");
    expect(url.search).toBe("");
    expect(spy.body).toEqual({
      tableName: "raw_data",
      page: 2,
      pageSize: 10,
      orderBy: "timestamp",
      orderDirection: "DESC",
    });
  });
  const mockExperimentData: ExperimentData = {
    columns: [
      { name: "id", type_name: "INT", type_text: "INT" },
      { name: "name", type_name: "STRING", type_text: "STRING" },
      { name: "value", type_name: "DOUBLE", type_text: "DOUBLE" },
      { name: "timestamp", type_name: "TIMESTAMP", type_text: "TIMESTAMP" },
    ],
    rows: [
      { id: "1", name: "Test 1", value: "10.5", timestamp: "2023-01-01T10:00:00" },
      { id: "2", name: "Test 2", value: "20.7", timestamp: "2023-01-02T11:00:00" },
    ],
    totalRows: 2,
    truncated: false,
  };

  function mountData(body?: ExperimentDataResponse) {
    return server.mount(contract.experiments.queryExperimentData, {
      body: body ?? [
        createExperimentDataTable({
          name: "test_table",
          data: mockExperimentData,
          totalPages: 5,
          totalRows: 100,
        }),
      ],
    });
  }

  it("should return table metadata and rows when data is available", async () => {
    mountData();

    const { result } = renderHook(() =>
      useExperimentData({
        experimentId: "experiment-123",
        page: 1,
        pageSize: 20,
        tableName: "test_table",
      }),
    );

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });

    const metadata = result.current.tableMetadata;
    expect(metadata).toBeDefined();
    expect(metadata?.totalPages).toBe(5);
    expect(metadata?.totalRows).toBe(100);
    expect(metadata?.errorColumn).toBeUndefined();
    expect(metadata?.columns).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          accessorKey: "id",
          header: "id",
          meta: { type: "INT" },
        }),
        expect.objectContaining({
          accessorKey: "name",
          header: "name",
          meta: { type: "STRING" },
        }),
        expect.objectContaining({
          accessorKey: "value",
          header: "value",
          meta: { type: "DOUBLE" },
        }),
        expect.objectContaining({
          accessorKey: "timestamp",
          header: "timestamp",
          meta: { type: "TIMESTAMP" },
        }),
      ]),
    );
    expect(metadata?.rawColumns).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: "id", type_name: "INT" }),
        expect.objectContaining({ name: "name", type_name: "STRING" }),
        expect.objectContaining({ name: "value", type_name: "DOUBLE" }),
        expect.objectContaining({ name: "timestamp", type_name: "TIMESTAMP" }),
      ]),
    );
    expect(result.current.tableRows).toEqual(mockExperimentData.rows);
    expect(result.current.error).toBeNull();
  });

  describe("telling reads apart", () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    it("moves dataUpdatedAt on a refetch that returns the same rows", async () => {
      const readAt = new Date("2026-11-19T09:00:00.000Z");
      const nextReadAt = new Date("2026-11-19T09:00:30.000Z");
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(readAt);
      mountData();
      const client = createTestQueryClient();
      const { result } = renderHook(
        () =>
          useExperimentData({
            experimentId: "experiment-123",
            page: 1,
            pageSize: 20,
            tableName: "test_table",
          }),
        { queryClient: client },
      );
      await waitFor(() => expect(result.current.dataUpdatedAt).toBe(readAt.getTime()));
      const rows = result.current.tableRows;

      vi.setSystemTime(nextReadAt);
      await client.invalidateQueries();

      await waitFor(() => expect(result.current.dataUpdatedAt).toBe(nextReadAt.getTime()));
      expect(result.current.tableRows).toBe(rows);
    });
  });

  it("keeps a renamed field's own name and source in the columns the table and pickers read", async () => {
    const renamedFrom: ExperimentDataColumn["renamedFrom"] = {
      name: "device",
      source: "macro_output",
    };
    mountData([
      createExperimentDataTable({
        name: "test_table",
        data: {
          ...mockExperimentData,
          columns: [
            ...mockExperimentData.columns,
            { name: "device_output", type_name: "STRING", type_text: "STRING", renamedFrom },
          ],
        },
      }),
    ]);

    const { result } = renderHook(() =>
      useExperimentData({
        experimentId: "experiment-123",
        page: 1,
        pageSize: 20,
        tableName: "test_table",
      }),
    );

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });

    expect(result.current.tableMetadata?.rawColumns).toContainEqual({
      name: "device_output",
      type_name: "STRING",
      type_text: "STRING",
      renamedFrom,
    });
  });

  it("keeps the current page on screen while the next one loads, when asked", async () => {
    mountData();
    const { result, rerender } = renderHook(
      ({ page, keepPreviousPage }: { page: number; keepPreviousPage: boolean }) =>
        useExperimentData({
          experimentId: "experiment-123",
          page,
          pageSize: 20,
          tableName: "test_table",
          keepPreviousPage,
        }),
      { initialProps: { page: 1, keepPreviousPage: true } },
    );
    await waitFor(() => expect(result.current.tableRows).toHaveLength(2));

    server.mount(contract.experiments.queryExperimentData, { body: [], delay: 999_999 });
    rerender({ page: 2, keepPreviousPage: true });

    expect(result.current.tableRows).toHaveLength(2);
    expect(result.current.isRefreshing).toBe(true);

    rerender({ page: 3, keepPreviousPage: false });

    expect(result.current.tableRows).toBeUndefined();
    expect(result.current.isLoading).toBe(true);
  });

  const viewChanges: { name: string; input: Partial<UseExperimentDataParams> }[] = [
    { name: "sort column", input: { orderBy: "value" } },
    { name: "sort direction", input: { orderDirection: "DESC" } },
    { name: "filter", input: { filters: [{ column: "id", operator: "equals", value: 1 }] } },
    { name: "projection", input: { columns: ["id"] } },
    { name: "table", input: { tableName: "other_table" } },
    { name: "experiment", input: { experimentId: "other-experiment" } },
    { name: "page size", input: { pageSize: 10 } },
  ];
  describe.each(["initial", "paged", "sorted"])("view loading after %s history", (history) => {
    it.each(viewChanges)(
      "hides stale rows for a changed $name and resumes placeholders for page-only changes",
      async ({ input: change }) => {
        mountData();
        const initial: UseExperimentDataParams = {
          experimentId: "experiment-123",
          tableName: "test_table",
          page: 1,
          pageSize: 20,
          orderBy: "id",
          orderDirection: "ASC",
          keepPreviousPage: true,
        };
        const { result, rerender } = renderHook(
          (input: UseExperimentDataParams) => useExperimentData(input),
          { initialProps: initial },
        );
        await waitFor(() => expect(result.current.tableRows).toHaveLength(2));
        const current =
          history === "paged"
            ? { ...initial, page: 2 }
            : history === "sorted"
              ? { ...initial, orderBy: "timestamp" }
              : initial;
        if (history !== "initial") {
          rerender(current);
          await waitFor(() =>
            expect(result.current.isLoading || result.current.isRefreshing).toBe(false),
          );
        }
        let release: (() => void) | undefined;
        const pending = new Promise<void>((resolve) => {
          release = resolve;
        });
        const request = server.mount(contract.experiments.queryExperimentData, {
          body: [createExperimentDataTable({ data: mockExperimentData })],
          unblock: pending,
        });
        const next = { ...current, ...change, page: 1 };
        rerender(next);
        await waitFor(() => expect(request.called).toBe(true));
        expect(result.current.tableRows).toBeUndefined();
        expect(result.current.isLoading).toBe(true);
        expect(result.current.isRefreshing).toBe(false);
        release?.();
        await waitFor(() => expect(result.current.tableRows).toHaveLength(2));
        let releasePage: (() => void) | undefined;
        const pendingPage = new Promise<void>((resolve) => {
          releasePage = resolve;
        });
        const pageRequest = server.mount(contract.experiments.queryExperimentData, {
          body: [createExperimentDataTable({ data: mockExperimentData })],
          unblock: pendingPage,
        });
        rerender({ ...next, page: 3 });
        await waitFor(() => expect(pageRequest.called).toBe(true));
        expect(result.current.tableRows).toHaveLength(2);
        expect(result.current.isRefreshing).toBe(true);
        expect(result.current.isLoading).toBe(false);
        releasePage?.();
        await waitFor(() => expect(result.current.isRefreshing).toBe(false));
      },
    );
  });

  it("should start in loading state before data arrives", async () => {
    mountData();

    const { result } = renderHook(() =>
      useExperimentData({
        experimentId: "experiment-123",
        page: 1,
        pageSize: 20,
        tableName: "test_table",
      }),
    );

    // Initially loading
    expect(result.current.isLoading).toBe(true);
    expect(result.current.tableMetadata).toBeUndefined();
    expect(result.current.tableRows).toBeUndefined();

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });
  });

  it("should handle error state", async () => {
    server.mount(contract.experiments.queryExperimentData, { status: 500 });

    const { result } = renderHook(() =>
      useExperimentData({
        experimentId: "experiment-123",
        page: 1,
        pageSize: 20,
        tableName: "test_table",
      }),
    );

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });

    expect(result.current.tableMetadata).toBeUndefined();
    expect(result.current.tableRows).toBeUndefined();
    expect(result.current.error).not.toBeNull();
  });

  it("should sort columns by type precedence correctly", async () => {
    const mixedData: ExperimentData = {
      columns: [
        { name: "chart_data", type_name: "ARRAY", type_text: "ARRAY<DOUBLE>" },
        {
          name: "struct_data",
          type_name: "ARRAY",
          type_text: "ARRAY<STRUCT<name: STRING, age: INT>>",
        },
        { name: "id", type_name: "INT", type_text: "INT" },
        {
          name: "annotations",
          type_name: "ARRAY",
          type_text:
            "ARRAY<STRUCT<id: STRING, rowId: STRING, type: STRING, content: STRUCT<text: STRING, flagType: STRING>, createdBy: STRING, createdByName: STRING, createdAt: TIMESTAMP, updatedAt: TIMESTAMP>>",
        },
        { name: "timestamp", type_name: "TIMESTAMP", type_text: "TIMESTAMP" },
        { name: "map_data", type_name: "MAP", type_text: "MAP<STRING, STRING>" },
        { name: "name", type_name: "STRING", type_text: "STRING" },
        { name: "value", type_name: "DOUBLE", type_text: "DOUBLE" },
        { name: "count", type_name: "INT", type_text: "INT" },
        { name: "amount", type_name: "BIGINT", type_text: "BIGINT" },
        { name: "other", type_name: "UNKNOWN", type_text: "UNKNOWN" },
      ],
      rows: [
        {
          chart_data: "[1,2,3]",
          struct_data: '[{"name": "John", "age": 30}]',
          id: "1",
          annotations: "[]",
          timestamp: "2023-01-01T10:00:00",
          map_data: '{"key1": "value1", "key2": "value2"}',
          name: "Test",
          value: "10.5",
          count: "5",
          amount: "1000000",
          other: "something",
        },
      ],
      totalRows: 1,
      truncated: false,
    };

    mountData([
      createExperimentDataTable({
        name: "test_table",
        data: mixedData,
        totalPages: 1,
        totalRows: 1,
      }),
    ]);

    const { result } = renderHook(() =>
      useExperimentData({
        experimentId: "experiment-123",
        page: 1,
        pageSize: 20,
        tableName: "test_table",
      }),
    );

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });

    const columnOrder = result.current.tableMetadata?.columns.map((col) => col.accessorKey);
    expect(columnOrder).toEqual([
      "timestamp",
      "struct_data",
      "annotations",
      "map_data",
      "name",
      "id",
      "value",
      "count",
      "amount",
      "chart_data",
      "other",
    ]);
  });

  it("should set smaller width for array columns", async () => {
    const arrayData: ExperimentData = {
      columns: [
        { name: "temperature", type_name: "INT", type_text: "INT" },
        { name: "chart_data", type_name: "ARRAY", type_text: "ARRAY<DOUBLE>" },
        { name: "array_data", type_name: "ARRAY", type_text: "ARRAY<STRING>" },
        { name: "name", type_name: "STRING", type_text: "STRING" },
      ],
      rows: [{ id: "1", chart_data: "[1,2,3]", array_data: "[a,b,c]", name: "Test" }],
      totalRows: 1,
      truncated: false,
    };

    mountData([
      createExperimentDataTable({
        name: "test_table",
        data: arrayData,
        totalPages: 1,
        totalRows: 1,
      }),
    ]);

    const { result } = renderHook(() =>
      useExperimentData({
        experimentId: "experiment-123",
        page: 1,
        pageSize: 20,
        tableName: "test_table",
      }),
    );

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });

    const columns = result.current.tableMetadata?.columns;
    expect(columns).toBeDefined();

    const chartColumn = columns?.find((col) => col.accessorKey === "chart_data");
    const arrayColumn = columns?.find((col) => col.accessorKey === "array_data");
    const stringColumn = columns?.find((col) => col.accessorKey === "name");

    expect(chartColumn?.size).toBe(120);
    expect(arrayColumn?.size).toBe(120);
    expect(stringColumn?.size).toBeUndefined();
  });

  it("should handle empty data gracefully", async () => {
    mountData([
      createExperimentDataTable({
        name: "test_table",
        data: { columns: [], rows: [], totalRows: 0, truncated: false },
        totalPages: 0,
        totalRows: 0,
      }),
    ]);

    const { result } = renderHook(() =>
      useExperimentData({
        experimentId: "experiment-123",
        page: 1,
        pageSize: 20,
        tableName: "test_table",
      }),
    );

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });

    expect(result.current.tableMetadata).toEqual({
      columns: [],
      totalPages: 0,
      totalRows: 0,
      errorColumn: undefined,
      rawColumns: [],
    });
    expect(result.current.tableRows).toEqual([]);
  });

  it("should handle empty body array gracefully", async () => {
    mountData([]);

    const { result } = renderHook(() =>
      useExperimentData({
        experimentId: "experiment-123",
        page: 1,
        pageSize: 20,
        tableName: "test_table",
      }),
    );

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });

    expect(result.current.tableMetadata).toBeUndefined();
    expect(result.current.tableRows).toBeUndefined();
  });
});
