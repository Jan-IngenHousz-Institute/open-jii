import { resetOrganizationResources } from "@/hooks/organization/organization-cache";
import { orpc } from "@/lib/orpc";
import { createSearchResult } from "@/test/factories";
import { arrayParam } from "@/test/list-request";
import { server } from "@/test/msw/server";
import { createTestQueryClient, renderHook, waitFor } from "@/test/test-utils";
import { onlineManager } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";

import { contract } from "@repo/api/contract";
import { useSession } from "@repo/auth/client";

import { useGlobalSearch } from "./useGlobalSearch";

function mockSession(userId: string | undefined, isPending = false) {
  vi.mocked(useSession).mockReturnValue({
    data: userId ? { user: { id: userId } } : null,
    isPending,
  } as ReturnType<typeof useSession>);
}

describe("useGlobalSearch", () => {
  afterEach(() => mockSession(undefined));

  it("sends type filters and explicit name ordering and resets to all types by relevance", async () => {
    mockSession("user-a");
    const request = server.mount(contract.search.globalSearch, { body: { results: [] } });
    const { rerender } = renderHook(
      ({ filtered }) =>
        useGlobalSearch(
          "  soil  ",
          12,
          filtered
            ? {
                types: ["experiment", "workbook"],
                excludeTypes: ["workbook"],
                sort: [{ field: "name", direction: "desc" }],
              }
            : { types: [], excludeTypes: [], sort: [] },
        ),
      { initialProps: { filtered: true } },
    );
    await waitFor(() => expect(request.callCount).toBe(1));
    expect(arrayParam(request.url, "types")).toEqual(["experiment", "workbook"]);
    expect(arrayParam(request.url, "excludeTypes")).toEqual(["workbook"]);
    expect(request.calls[0].query).toMatchObject({
      query: "soil",
      limit: "12",
      "sort[0][field]": "name",
      "sort[0][direction]": "desc",
    });
    rerender({ filtered: false });
    await waitFor(() => expect(request.callCount).toBe(2));
    expect(request.calls[1].query).toEqual({ query: "soil", limit: "12" });
  });

  it("drops previous results as soon as the search excludes their type", async () => {
    mockSession("user-a");
    const row = createSearchResult({ type: "workbook" });
    server.mount(contract.search.globalSearch, { body: { results: [row] } });
    const { result, rerender } = renderHook(
      (exclude: boolean) =>
        useGlobalSearch("soil", 20, exclude ? { excludeTypes: ["workbook"] } : {}),
      { initialProps: false },
    );
    await waitFor(() => expect(result.current.results).toEqual([row]));
    server.mount(contract.search.globalSearch, { body: { results: [] } });
    rerender(true);

    expect(result.current.results).toEqual([]);
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.results).toEqual([]);
  });

  it("keeps revoked results hidden when the palette reopens offline", async () => {
    mockSession("user-a");
    const row = createSearchResult({ type: "workbook" });
    server.mount(contract.search.globalSearch, { body: { results: [row] } });
    const queryClient = createTestQueryClient();
    queryClient.setQueryDefaults(orpc.search.globalSearch.key(), { gcTime: Infinity });
    const { result, rerender, unmount } = renderHook((term: string) => useGlobalSearch(term), {
      initialProps: "soil",
      queryClient,
    });
    await waitFor(() => expect(result.current.results).toEqual([row]));

    // Closing the palette clears its term, but leaves its observer mounted.
    rerender("");
    await waitFor(() => expect(result.current.enabled).toBe(false));
    await resetOrganizationResources(queryClient);
    onlineManager.setOnline(false);
    try {
      rerender("soil");
      await waitFor(() => expect(result.current.isPaused).toBe(true));
      expect(result.current.results).toEqual([]);
    } finally {
      unmount();
      onlineManager.setOnline(true);
    }
  });

  it("scopes cached results to the signed-in principal", async () => {
    mockSession("user-a");
    server.mount(contract.search.globalSearch, { body: { results: [] } });
    const queryClient = createTestQueryClient();

    const { result } = renderHook(() => useGlobalSearch("photosynthesis"), { queryClient });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    const [query] = queryClient.getQueryCache().findAll({
      queryKey: orpc.search.globalSearch.key(),
    });
    expect(query.queryKey.at(-1)).toEqual({ principal: "user-a" });
    expect(query.meta).toEqual({ principal: "user-a" });
  });

  it("stops searching once the session has ended", async () => {
    mockSession("user-a");
    const searchRequest = server.mount(contract.search.globalSearch, { body: { results: [] } });
    const queryClient = createTestQueryClient();
    const { result, rerender } = renderHook(() => useGlobalSearch("photosynthesis"), {
      queryClient,
    });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    mockSession(undefined);
    rerender();

    expect(queryClient.isFetching()).toBe(0);
    expect(searchRequest.callCount).toBe(1);
  });

  it("stays in the searching state while the session is resolving", async () => {
    mockSession(undefined, true);
    const { result } = renderHook(() => useGlobalSearch("photosynthesis"));

    await waitFor(() => expect(result.current.enabled).toBe(true));
    expect(result.current.isSearching).toBe(true);
    expect(result.current.results).toEqual([]);
  });

  it("does not retain one principal's results while another principal loads", async () => {
    mockSession("user-a");
    server.mount(contract.search.globalSearch, {
      body: {
        results: [
          createSearchResult({
            type: "organization",
            id: "org-private",
            title: "Private Lab",
            meta: "research_institute",
          }),
        ],
      },
    });
    const queryClient = createTestQueryClient();
    const { result, rerender } = renderHook(() => useGlobalSearch("photosynthesis"), {
      queryClient,
    });
    await waitFor(() => expect(result.current.results).toHaveLength(1));

    let release!: () => void;
    const unblock = new Promise<void>((resolve) => {
      release = resolve;
    });
    server.mount(contract.search.globalSearch, { body: { results: [] }, unblock });
    mockSession("user-b");
    rerender();

    expect(result.current.results).toEqual([]);
    release();
    await waitFor(() => expect(result.current.isFetching).toBe(false));
  });
});
