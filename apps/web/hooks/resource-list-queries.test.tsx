import { createExperiment, createMacro, createProtocol, createWorkbook } from "@/test/factories";
import { arrayParam, listEnvelope, openOnUrl } from "@/test/list-request";
import { server } from "@/test/msw/server";
import { act, renderHook, waitFor } from "@/test/test-utils";
import { describe, expect, expectTypeOf, it } from "vitest";

import { useExperiments } from "./experiment/useExperiments/useExperiments";
import { useMacros } from "./macro/useMacros/useMacros";
import { useProtocols } from "./protocol/useProtocols/useProtocols";
import type { macrosListQuery } from "./resource-list-queries";
import { useWorkbooks } from "./workbook/useWorkbooks/useWorkbooks";

it("uses scope without a filter alias in macro list inputs", () => {
  type Input = Parameters<typeof macrosListQuery>[1];
  expectTypeOf<Input>().not.toHaveProperty("filter");
  expectTypeOf<Input["scope"]>().toEqualTypeOf<"all" | "related" | undefined>();
});

describe.each([
  {
    section: "experiments",
    useList: useExperiments,
    endpoint: "experiment" as const,
    row: createExperiment({ id: "e-1", name: "E1" }),
    term: "wheat",
    filters: "status=active,stale&visibility=public",
    field: "status",
  },
  {
    section: "macros",
    useList: useMacros,
    endpoint: "macro" as const,
    row: createMacro({ id: "m-1", name: "M1" }),
    term: "anova",
    filters: "language=python,r&visibility=public",
    field: "language",
  },
  {
    section: "protocols",
    useList: useProtocols,
    endpoint: "protocol" as const,
    row: createProtocol({ id: "p-1", name: "P1" }),
    term: "fluor",
    filters: "family=ambyte,multispeq&visibility=private",
    field: "family",
  },
  {
    section: "workbooks",
    useList: useWorkbooks,
    endpoint: "workbook" as const,
    row: createWorkbook({ id: "w-1", name: "W1" }),
    term: "soil",
    filters: "visibility=private,public",
    field: "usedBy",
  },
])("$section", ({ section, useList, endpoint, row, term, filters, field }) => {
  const path = `/platform/${section}`;
  const filterParams = new URLSearchParams(filters);

  it("uses the link's term and page immediately and keeps the full server response in relevance order", async () => {
    openOnUrl(path, `q=${term}&page=2`);
    const body = { ...listEnvelope([row], 2, 2), totalCount: 21 };
    const spy = server.mount(endpoint, { body });

    const { result } = renderHook(() => useList());

    expect(result.current.search).toBe(term);
    expect(result.current.debouncedSearch).toBe(term);
    await waitFor(() => expect(result.current.data).toEqual(body));
    expect(spy.calls[0]?.query).toMatchObject({ search: term, page: "2" });
    expect(spy.calls[0]?.url).not.toContain("sort");
    if (section === "macros") expect(spy.calls[0]?.query.fields).toBe("summary");
  });

  it("resets the page on search and sends all filters and ordered sort columns", async () => {
    const sort = [
      { field: "name", direction: "asc" },
      { field, direction: "desc" },
    ];
    const params = new URLSearchParams({ page: "2", sort: JSON.stringify(sort) });
    openOnUrl(path, `${filters}&${params.toString()}`);
    const spy = server.mount(endpoint, { body: listEnvelope([], 2, 2) });
    const { result } = renderHook(() => useList());
    expect(result.current.page).toBe(2);

    act(() => result.current.setSearch(term));

    await waitFor(() => expect(spy.calls.at(-1)?.query.search).toBe(term));
    expect(result.current.page).toBe(1);
    expect(new URL(window.location.href).searchParams.has("page")).toBe(false);
    const call = spy.calls.at(-1);
    for (const [key, values] of filterParams) {
      expect(arrayParam(call?.url ?? "", key)).toEqual(values.split(","));
    }
    expect(call?.query).toMatchObject({
      "sort[0][field]": "name",
      "sort[0][direction]": "asc",
      "sort[1][field]": field,
      "sort[1][direction]": "desc",
      page: "1",
    });
    expect(call?.query.scope).toBeUndefined();
  });

  it("browses without filters, sort or a whitespace-only term", async () => {
    openOnUrl(path, "");
    const spy = server.mount(endpoint, { body: listEnvelope([]) });
    const { result } = renderHook(() => useList());
    act(() => result.current.setSearch("   "));

    await waitFor(() => expect(result.current.debouncedSearch).toBe("   "));
    expect(spy.called).toBe(true);
    const url = spy.calls.at(-1)?.url ?? "";
    for (const key of filterParams.keys()) expect(arrayParam(url, key)).toEqual([]);
    expect(url).not.toContain("sort");
    expect(spy.calls.some((call) => "search" in call.query)).toBe(false);
  });

  it("ignores a sort field from a different resource", async () => {
    const sort = [{ field: field === "language" ? "family" : "language", direction: "desc" }];
    openOnUrl(path, new URLSearchParams({ q: term, sort: JSON.stringify(sort) }).toString());
    const spy = server.mount(endpoint, { body: listEnvelope([]) });

    const { result } = renderHook(() => useList());

    expect(result.current.sort).toEqual([]);
    await waitFor(() => expect(spy.called).toBe(true));
    expect(spy.calls[0]?.url).not.toContain("sort");
  });
});

describe("experiment archive", () => {
  it("restores search alongside the archived status in the first request", async () => {
    openOnUrl("/platform/experiments-archive", "q=lighting");
    const spy = server.mount("experiment", { body: listEnvelope([]) });

    const { result } = renderHook(() => useExperiments({ archived: true }));

    expect(result.current.search).toBe("lighting");
    await waitFor(() => expect(spy.called).toBe(true));
    expect(spy.calls[0]?.query.search).toBe("lighting");
    expect(arrayParam(spy.calls[0]?.url ?? "", "status")).toEqual(["archived"]);
  });

  it("asks for related archived experiments and applies visibility", async () => {
    openOnUrl("/platform/experiments-archive", "visibility=public");
    const spy = server.mount("experiment", { body: listEnvelope([]) });

    renderHook(() => useExperiments({ archived: true }));

    await waitFor(() => expect(spy.called).toBe(true));
    const call = spy.calls.at(-1);
    expect(call?.query.scope).toBe("related");
    expect(arrayParam(call?.url ?? "", "status")).toEqual(["archived"]);
    expect(arrayParam(call?.url ?? "", "visibility")).toEqual(["public"]);
  });

  it("neither applies nor counts a stray status param", async () => {
    openOnUrl("/platform/experiments-archive", "status=active");
    const spy = server.mount("experiment", { body: listEnvelope([]) });

    const { result } = renderHook(() => useExperiments({ archived: true }));

    expect(result.current.filters.status).toEqual([]);
    expect(result.current.hasActiveFilters).toBe(false);
    await waitFor(() => expect(spy.called).toBe(true));
    expect(arrayParam(spy.calls.at(-1)?.url ?? "", "status")).toEqual(["archived"]);
  });
});
