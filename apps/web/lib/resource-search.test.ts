import { API_URL } from "@/test/msw/mount";
import { server } from "@/test/msw/server";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import { orpcClient } from "./orpc";
import { createOrpcClientWithCookie } from "./server-orpc";

describe("resource search over HTTP", () => {
  const search = "  maize  ";
  const views = [
    ["experiment", orpcClient.experiments.listExperiments],
    ["protocol", orpcClient.protocols.listProtocols],
    ["macro", orpcClient.macros.listMacros],
    ["workbook", orpcClient.workbooks.listWorkbooks],
    ["device", orpcClient.iot.listIotDevices],
    ["organization", orpcClient.organizations.listOrganizations],
  ] as const;

  it.each(views)(
    "routes the %s list through search and unwraps its own rows",
    async (view, list) => {
      const data = view === "organization" ? { organizations: [] } : [];
      server.use(
        http.get(`${API_URL}/api/v1/search`, ({ request }) => {
          expect(Object.fromEntries(new URL(request.url).searchParams)).toEqual({
            view,
            query: "maize",
          });
          return HttpResponse.json({ view, data });
        }),
      );
      expect(await list({ search })).toEqual(data);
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
    expect(
      await client.experiments.listExperiments({
        search,
        page: 4,
        pageSize: 10,
        scope: "related",
        sort: [{ field: "name", direction: "asc" }],
      }),
    ).toEqual(page);
  });

  it("browses without a term and rejects the wrong search view", async () => {
    server.use(
      http.get(`${API_URL}/api/v1/workbooks`, () => HttpResponse.json([])),
      http.get(`${API_URL}/api/v1/search`, () => HttpResponse.json({ view: "device", data: [] })),
    );
    expect(await orpcClient.workbooks.listWorkbooks({ search: "  " })).toEqual([]);
    await expect(orpcClient.workbooks.listWorkbooks({ search })).rejects.toThrow(
      "Unexpected resource search response",
    );
  });
});
