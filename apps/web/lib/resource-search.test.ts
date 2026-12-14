import { listQueryKeys } from "@/hooks/list-query-keys";
import { useUpdateOrganizationTeam } from "@/hooks/organization/useUpdateOrganizationTeam/useUpdateOrganizationTeam";
import {
  experimentsListQuery,
  listQueries,
  organizationsListQuery,
} from "@/hooks/resource-list-queries";
import { API_URL } from "@/test/msw/mount";
import { server } from "@/test/msw/server";
import { renderHook } from "@/test/test-utils";
import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import { QueryClient, dehydrate, hydrate } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import { orpc, orpcClient } from "./orpc";
import { createOrpcClientWithCookie } from "./server-orpc";

describe("resource search over HTTP", () => {
  const search = "  maize  ";
  const lists = listQueries(orpc);
  const views = [
    ["experiment", lists.experiments.listExperiments.call],
    ["protocol", lists.protocols.listProtocols.call],
    ["macro", lists.macros.listMacros.call],
    ["workbook", lists.workbooks.listWorkbooks.call],
    ["device", lists.iot.listIotDevices.call],
    ["organization", lists.organizations.listOrganizations.call],
  ] as const;

  it.each(views)(
    "routes the %s list through search and unwraps its own rows",
    async (view, list) => {
      const data = view === "organization" ? { organizations: [] } : [];
      const requests: Record<string, string>[] = [];
      server.use(
        http.get(`${API_URL}/api/v1/search`, ({ request }) => {
          requests.push(Object.fromEntries(new URL(request.url).searchParams));
          return HttpResponse.json({ view, data });
        }),
      );
      for (const input of [{}, { search }, { search: "   " }]) {
        expect(await list(input)).toEqual(data);
      }
      expect(requests).toEqual([{ view }, { view, query: "maize" }, { view }]);
    },
  );

  it("preserves server-side credentials, filters, ordering and the full page", async () => {
    const client = createOrpcClientWithCookie("session=fixture");
    const page = {
      items: [],
      page: 4,
      pageSize: 10,
      totalPages: 3,
      totalCount: 29,
      activityAvailable: true,
    };
    server.use(
      http.get(`${API_URL}/api/v1/search`, ({ request }) => {
        expect(request.headers.get("cookie")).toBe("session=fixture");
        expect(Object.fromEntries(new URL(request.url).searchParams)).toMatchObject({
          view: "experiment",
          query: "maize",
          page: "4",
          pageSize: "10",
          scope: "related",
          "sort[0][field]": "name",
          "sort[0][direction]": "asc",
        });
        return HttpResponse.json({ view: "experiment", data: page });
      }),
    );
    const input = {
      search,
      page: 4,
      pageSize: 10,
      scope: "related" as const,
      sort: [{ field: "name" as const, direction: "asc" as const }],
    };
    const serverCache = new QueryClient();
    await serverCache.fetchQuery(experimentsListQuery(createTanstackQueryUtils(client), input));
    const browser = new QueryClient();
    hydrate(browser, dehydrate(serverCache));
    const query = experimentsListQuery(orpc, input);
    const key = orpc.experiments.listExperiments.queryKey({ input });
    expect(query.queryKey).toEqual(key);
    expect(browser.getQueryData(key)).toEqual(page);
    await browser.invalidateQueries({ queryKey: listQueryKeys.experiments()[0] });
    expect(browser.getQueryState(key)?.isInvalidated).toBe(true);
  });

  it("isolates directory results by account and refreshes team-name searches after a rename", async () => {
    const cache = new QueryClient();
    const first = organizationsListQuery(orpc, "first", { scope: "all", search: "leaf team" });
    const second = organizationsListQuery(orpc, "second", { scope: "all", search: "leaf team" });
    const data = { organizations: [] };
    server.use(
      http.get(`${API_URL}/api/v1/search`, () => HttpResponse.json({ view: "organization", data })),
    );
    await cache.fetchQuery(first);
    expect(cache.getQueryData(first.queryKey)).toEqual(data);
    expect(cache.getQueryData(second.queryKey)).toBeUndefined();
    const protocols = orpc.protocols.listProtocols.queryKey({ input: { search: "leaf" } });
    cache.setQueryData(protocols, []);
    const { result } = renderHook(() => useUpdateOrganizationTeam("org"), { queryClient: cache });
    await result.current.mutateAsync({ teamId: "team", name: "canopy" });
    expect(cache.getQueryData(protocols)).toEqual([]);
    expect(cache.getQueryState(protocols)?.isInvalidated).toBe(false);
    expect(cache.getQueryState(first.queryKey)?.isInvalidated).toBe(true);
  });

  it("leaves other list consumers on their original route and rejects a mismatched view", async () => {
    server.use(
      http.get(`${API_URL}/api/v1/workbooks`, ({ request }) => {
        expect(new URL(request.url).searchParams.get("search")).toBe("maize");
        return HttpResponse.json([]);
      }),
      http.get(`${API_URL}/api/v1/search`, () => HttpResponse.json({ view: "device", data: [] })),
    );
    expect(await orpcClient.workbooks.listWorkbooks({ search: "maize" })).toEqual([]);
    await expect(lists.workbooks.listWorkbooks.call({})).rejects.toThrow(
      "Unexpected resource search response",
    );
  });
});
