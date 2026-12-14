import { lists, orpc } from "@/lib/orpc";
import { createWorkbookDetail } from "@/test/factories";
import { server } from "@/test/msw/server";
import { renderHook, waitFor, act, createTestQueryClient } from "@/test/test-utils";
import { describe, it, expect, vi } from "vitest";

import { contract } from "@repo/api/contract";

import { useWorkbookDelete } from "./useWorkbookDelete";

describe("useWorkbookDelete", () => {
  it("calls DELETE /workbooks/:id", async () => {
    const spy = server.mount(contract.workbooks.deleteWorkbook, { status: 204 });

    const { result } = renderHook(() => useWorkbookDelete());

    act(() => {
      result.current.mutate({ id: "wb-1" });
    });

    await waitFor(() => {
      expect(spy.params).toMatchObject({ id: "wb-1" });
    });
  });

  it("completes the delete mutation", async () => {
    server.mount(contract.workbooks.deleteWorkbook, { status: 204 });

    const { result } = renderHook(() => useWorkbookDelete());

    act(() => {
      result.current.mutate({ id: "wb-2" });
    });

    await waitFor(() => {
      expect(result.current.isSuccess).toBe(true);
    });
  });

  it("removes the individual workbook query from cache", async () => {
    server.mount(contract.workbooks.deleteWorkbook, { status: 204 });

    const detailKey = orpc.workbooks.getWorkbook.queryKey({ input: { id: "wb-3" } });
    const queryClient = createTestQueryClient();
    queryClient.setQueryDefaults(detailKey, { gcTime: Infinity });
    queryClient.setQueryData(detailKey, createWorkbookDetail({ id: "wb-3" }));

    const { result } = renderHook(() => useWorkbookDelete(), { queryClient });

    act(() => {
      result.current.mutate({ id: "wb-3" });
    });

    await waitFor(() => {
      expect(queryClient.getQueryData(detailKey)).toBeUndefined();
    });
  });

  it("keeps the workbook detail when the server refuses deletion", async () => {
    server.mount(contract.workbooks.deleteWorkbook, {
      status: 409,
      body: { message: "This workbook cannot be deleted." },
    });

    const input = { id: "wb-4" };
    const detailKey = orpc.workbooks.getWorkbook.queryKey({ input });
    const queryClient = createTestQueryClient();
    queryClient.setQueryDefaults(detailKey, { gcTime: Infinity });
    const workbook = createWorkbookDetail({ ...input, experimentCount: 0 });
    queryClient.setQueryData(detailKey, workbook);
    const { result } = renderHook(() => useWorkbookDelete(), { queryClient });

    act(() => result.current.mutate(input));

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(queryClient.getQueryData(detailKey)).toEqual(workbook);
  });

  it("invalidates workbooks query on settled", async () => {
    server.mount(contract.workbooks.deleteWorkbook, { status: 204 });

    const queryClient = createTestQueryClient();
    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");

    const { result } = renderHook(() => useWorkbookDelete(), { queryClient });

    act(() => {
      result.current.mutate({ id: "wb-1" });
    });

    await waitFor(() => {
      expect(invalidateSpy).toHaveBeenCalledWith(
        expect.objectContaining({ queryKey: lists.workbooks.listWorkbooks.key() }),
      );
    });
  });
});
