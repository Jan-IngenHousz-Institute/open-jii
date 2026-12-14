import { describe, expect, it, vi } from "vitest";

import { resourceLists } from "./resource-search.ts";

describe("resource list adapters", () => {
  it("keeps the list input intact and sends only the search view's fields", async () => {
    const call = vi.fn<Parameters<typeof resourceLists>[0]>();
    const lists = resourceLists(call);
    const options = { signal: new AbortController().signal };
    const input = { search: "  leaf  ", page: 2, filter: "member" } as const;
    const page = {
      items: [],
      page: 2,
      pageSize: 20,
      totalCount: 0,
      totalPages: 0,
      activityAvailable: true,
    };
    call.mockResolvedValueOnce({ view: "experiment", data: page });
    expect(await lists.experiments.listExperiments(input, options)).toBe(page);
    expect(input).toEqual({ search: "  leaf  ", page: 2, filter: "member" });
    expect(call.mock.calls[0]).toStrictEqual([
      { view: "experiment", query: "leaf", page: 2, scope: "related" },
      options,
    ]);
  });

  it("resolves legacy aliases locally and lets explicit scope win", async () => {
    const call = vi.fn<Parameters<typeof resourceLists>[0]>();
    const lists = resourceLists(call);
    call.mockResolvedValueOnce({ view: "protocol", data: [] });
    await lists.protocols.listProtocols({ search: " ", filter: "my", scope: "all" });
    call.mockResolvedValueOnce({ view: "macro", data: [] });
    await lists.macros.listMacros({ filter: "my", fields: "summary" });
    call.mockResolvedValueOnce({ view: "workbook", data: [] });
    await lists.workbooks.listWorkbooks({ filter: "my" });
    expect(call.mock.calls.map(([input]) => input)).toStrictEqual([
      { view: "protocol", query: undefined, scope: "all" },
      { view: "macro", query: undefined, scope: "related", fields: "summary" },
      { view: "workbook", query: undefined, scope: "related" },
    ]);
  });

  it("rejects a different view or compact matches before caching the response", async () => {
    const call = vi.fn<Parameters<typeof resourceLists>[0]>();
    const lists = resourceLists(call);
    call.mockResolvedValueOnce({ view: "device", data: [] });
    await expect(lists.organizations.listOrganizations({})).rejects.toThrow(
      "Unexpected resource search response",
    );
    call.mockResolvedValueOnce({ results: [] });
    await expect(lists.iot.listIotDevices({})).rejects.toThrow(
      "Unexpected resource search response",
    );
  });
});
