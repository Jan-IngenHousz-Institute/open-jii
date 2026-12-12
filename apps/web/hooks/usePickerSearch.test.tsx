import { createMacro, createProtocol, createWorkbook } from "@/test/factories";
import { server } from "@/test/msw/server";
import { act, createTestQueryClient, renderHook, waitFor } from "@/test/test-utils";
import { describe, expect, it } from "vitest";

import { contract } from "@repo/api/contract";

import { useMacroPicker, useProtocolPicker, useWorkbookPicker } from "./usePickerSearch";

describe.each([
  {
    name: "protocol",
    usePicker: useProtocolPicker,
    endpoint: contract.protocols.listProtocols,
    row: createProtocol(),
  },
  {
    name: "macro",
    usePicker: () => useMacroPicker({ language: "r" }),
    endpoint: contract.macros.listMacros,
    row: createMacro({ language: "r" }),
  },
  {
    name: "workbook",
    usePicker: useWorkbookPicker,
    endpoint: contract.workbooks.listWorkbooks,
    row: createWorkbook(),
  },
])("$name picker", ({ name, usePicker, endpoint, row }) => {
  it("waits until opened, browses without pagination and requests only the settled term", async () => {
    const request = server.mount(endpoint, { body: [row] });
    const client = createTestQueryClient();
    const { result } = renderHook(() => usePicker(), { queryClient: client });
    expect(client.isFetching()).toBe(0);
    act(() => result.current.setOpen(true));
    expect(result.current.isPending).toBe(true);
    expect(result.current.isSearching).toBe(true);
    await waitFor(() => expect(result.current.data).toEqual([row]));
    expect(result.current.isSearching).toBe(false);
    expect(request.calls[0]?.query).not.toHaveProperty("search");

    for (const search of ["c", "ch", "chl", " chlo "]) act(() => result.current.setSearch(search));
    expect(result.current.isSearching).toBe(true);
    await waitFor(() => expect(request.calls.at(-1)?.query.search).toBe("chlo"));
    expect(request.calls.map(({ query }) => query.search)).toEqual([undefined, "chlo"]);
    for (const { query } of request.calls) {
      expect(query).not.toHaveProperty("page");
      if (name === "macro") expect(query).toMatchObject({ language: "r", fields: "summary" });
    }

    act(() => result.current.setSearch("   "));
    await waitFor(() => expect(request.callCount).toBe(3));
    expect(request.calls[2].query).not.toHaveProperty("search");
    await waitFor(() => expect(result.current.isSearching).toBe(false));
  });

  it("settles an empty response immediately and exposes failures", async () => {
    server.mount(endpoint, { body: [] });
    const { result } = renderHook(() => usePicker());
    act(() => result.current.setOpen(true));
    await waitFor(() => expect(result.current.data).toEqual([]));
    expect(result.current.isPending).toBe(false);
    expect(result.current.isSearching).toBe(false);
    server.mount(endpoint, { status: 400 });
    await act(async () => {
      await result.current.refetch();
    });
    await waitFor(() => expect(result.current.error).toBeTruthy());
  });
});

it("keeps the previous workbook list during both debounce and fetch", async () => {
  const workbooks = [createWorkbook({ name: "First" }), createWorkbook({ name: "Second" })];
  server.mount(contract.workbooks.listWorkbooks, { body: workbooks });
  const { result } = renderHook(() => useWorkbookPicker(workbooks[0].id));
  await waitFor(() => expect(result.current.data).toEqual(workbooks));
  let finish!: () => void;
  const unblock = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const request = server.mount(contract.workbooks.listWorkbooks, { body: [], unblock });
  act(() => result.current.setSearch("chlorophyll"));
  expect(result.current.isSearching).toBe(true);
  expect(result.current.data).toEqual(workbooks);
  await waitFor(() => expect(request.calls[0]?.query.search).toBe("chlorophyll"));
  expect(result.current.isSearching).toBe(true);
  expect(result.current.data).toEqual(workbooks);
  finish();
  await waitFor(() => expect(result.current.data).toEqual([]));
});
