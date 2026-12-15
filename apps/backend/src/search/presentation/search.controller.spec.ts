import { StatusCodes } from "http-status-codes";

import { contract } from "@repo/api/contract";
import type { GlobalSearchResponse } from "@repo/api/domains/search/search.schema";
import { eq, protocols, macros, protocolMacros } from "@repo/database";

import { AppError, failure } from "../../common/utils/fp-utils";
import { ListMacrosUseCase } from "../../macros/application/use-cases/list-macros/list-macros";
import { TestHarness } from "../../test/test-harness";
import { ListWorkbooksUseCase } from "../../workbooks/application/use-cases/list-workbooks/list-workbooks";

describe("SearchController", () => {
  const testApp = TestHarness.App;
  let userId: string;

  beforeAll(async () => {
    await testApp.setup();
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    userId = await testApp.createTestUser({});
  });

  afterEach(() => {
    testApp.afterEach();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  it("returns 200 with ranked results for a query", async () => {
    await testApp.createProtocol({ name: "Photosynthesis protocol", createdBy: userId });

    const response = await testApp
      .get(testApp.resolveOrpcPath(contract.search.globalSearch))
      .withAuth(userId)
      .query({ query: "photosynthesis" })
      .expect(StatusCodes.OK);

    const body = response.body as GlobalSearchResponse;
    expect(Array.isArray(body.results)).toBe(true);
    expect(body.results.some((result) => result.title === "Photosynthesis protocol")).toBe(true);
  });

  const search = () =>
    testApp.get(testApp.resolveOrpcPath(contract.search.globalSearch)).withAuth(userId);

  it("filters kinds before the limit and sorts the displayed names", async () => {
    await testApp.createProtocol({ name: "Chlorophyll A", createdBy: userId });
    const macro = await testApp.createMacro({ name: "Chlorophyll B", createdBy: userId });
    await testApp.createWorkbook({ name: "Chlorophyll C", createdBy: userId });
    const response = await search()
      .query("query=chlorophyll&types[0]=macro&types[1]=protocol&excludeTypes=protocol&limit=1")
      .expect(StatusCodes.OK);
    expect(response.body).toEqual({ results: [expect.objectContaining({ id: macro.id })] });
    const sorted = await search()
      .query("query=chlorophyll&sort[0][field]=name&sort[0][direction]=desc&limit=2")
      .expect(StatusCodes.OK);
    expect(sorted.body).toEqual({
      results: [
        expect.objectContaining({ title: "Chlorophyll C" }),
        expect.objectContaining({ title: "Chlorophyll B" }),
      ],
    });
  });

  it("filters visible rows and sorts the full set before paging", async () => {
    const stranger = await testApp.createTestUser();
    for (const name of ["Zinc", "Copper", "Iron"]) {
      await testApp.createExperiment({ name: "Nutrient " + name, userId, status: "active" });
    }
    await testApp.createExperiment({
      name: "Nutrient A",
      userId: stranger,
      visibility: "private",
      status: "active",
    });
    await testApp.createExperiment({
      name: "Nutrient B",
      userId,
      visibility: "public",
      status: "active",
    });
    await testApp.createExperiment({ name: "Nutrient C", userId, status: "archived" });
    const response = await search()
      .query(
        "view=experiment&query=nutrient&status=active&visibility=private&page=2&pageSize=1&sort[0][field]=name&sort[0][direction]=asc",
      )
      .expect(StatusCodes.OK);
    expect(response.body).toMatchObject({
      view: "experiment",
      data: {
        items: [{ name: "Nutrient Iron" }],
        page: 2,
        pageSize: 1,
        totalCount: 3,
        totalPages: 3,
      },
    });
  });

  it("requires authentication even when browsing without a keyword", async () => {
    await testApp
      .get(testApp.resolveOrpcPath(contract.search.globalSearch))
      .query({ view: "experiment" })
      .expect(StatusCodes.UNAUTHORIZED);
  });

  it.each(["experiments", "protocols", "macros", "workbooks", "organizations", "devices"])(
    "does not serve the retired GET /api/v1/%s",
    async (collection) => {
      const response = await testApp.get("/api/v1/" + collection).withAuth(userId);
      expect([StatusCodes.NOT_FOUND, StatusCodes.METHOD_NOT_ALLOWED]).toContain(response.status);
    },
  );

  it.each([undefined, "Greencanopy"])(
    "serves complete rows and pages for query %j",
    async (query) => {
      const name = "Greencanopy";
      await testApp.createExperiment({ name, userId, status: "active" });
      await testApp.createMacro({ name, createdBy: userId });
      await testApp.createWorkbook({ name, createdBy: userId });
      await testApp.createProtocol({ name, createdBy: userId });
      await testApp.createIotDevice({ name, createdBy: userId });
      const organizationId = await testApp.createOrganization(name, { visibility: "public" });
      await testApp.addOrganizationMember(organizationId, userId, "member");
      for (const view of ["experiment", "macro", "workbook", "protocol", "device"]) {
        const params = { query, view, ...(view === "macro" ? { fields: "summary" } : {}) };
        const picker = await search().query(params).expect(StatusCodes.OK);
        const page = await search()
          .query({ ...params, page: 1 })
          .expect(StatusCodes.OK);
        expect(picker.body).toMatchObject({ view, data: [{ name }] });
        expect(page.body).toMatchObject({
          view,
          data: { items: [{ name }], page: 1, pageSize: 20, totalCount: 1, totalPages: 1 },
        });
        if (view === "macro") {
          expect(picker.text).not.toContain('"code":');
          expect(page.text).not.toContain('"code":');
          const full = await search().query({ query, view }).expect(StatusCodes.OK);
          expect(full.body).toHaveProperty("data.0.code");
        }
      }
      const directory = await search()
        .query({ view: "organization", query, scope: "related" })
        .expect(StatusCodes.OK);
      expect(directory.body).toMatchObject({
        view: "organization",
        data: { organizations: [{ id: organizationId, membershipStatus: "member" }] },
      });
    },
  );

  it("filters experiments by membership, multiple statuses and visibility", async () => {
    for (const status of ["active", "stale", "published"] as const) {
      await testApp.createExperiment({ name: status, userId, status });
    }
    await testApp.createExperiment({
      name: "unrelated",
      status: "active",
      visibility: "public",
      userId: await testApp.createTestUser(),
    });
    const result = await search()
      .query(
        "view=experiment&scope=related&status[0]=active&status[1]=stale&visibility[0]=private&visibility[1]=public&sort[0][field]=name&sort[0][direction]=asc",
      )
      .expect(StatusCodes.OK);
    expect(result.body).toMatchObject({ data: [{ name: "active" }, { name: "stale" }] });
  });

  it("honours single and indexed protocol and macro filters", async () => {
    await testApp.createProtocol({
      name: "A",
      family: "ambyte",
      createdBy: userId,
      visibility: "private",
    });
    await testApp.createProtocol({
      name: "B",
      family: "multispeq",
      createdBy: userId,
      visibility: "private",
    });
    await testApp.createMacro({
      name: "C",
      language: "r",
      createdBy: userId,
      visibility: "private",
    });
    await testApp.createMacro({
      name: "D",
      language: "javascript",
      createdBy: userId,
      visibility: "private",
    });
    for (const [view, field, first, second, name] of [
      ["protocol", "family", "ambyte", "multispeq", "A"],
      ["macro", "language", "r", "javascript", "C"],
    ]) {
      const picker = await search()
        .query({ view, [field]: first, visibility: "private" })
        .expect(StatusCodes.OK);
      expect(picker.body).toMatchObject({ data: [{ name }] });
      const page = await search()
        .query(
          `view=${view}&${field}[0]=${first}&${field}[1]=${second}&visibility[0]=private&page=1`,
        )
        .expect(StatusCodes.OK);
      expect(page.body).toMatchObject({ data: { totalCount: 2 } });
    }
  });

  it("keeps picker order and adds compatibility counts only on pages", async () => {
    const alpha = await testApp.createProtocol({ name: "Alpha", createdBy: userId });
    const zulu = await testApp.createProtocol({ name: "Zulu", createdBy: userId });
    const first = await testApp.createMacro({ name: "Alpha", createdBy: userId });
    const last = await testApp.createMacro({ name: "Zulu", createdBy: userId });
    await testApp.database.update(protocols).set({ sortOrder: 1 }).where(eq(protocols.id, zulu.id));
    await testApp.database.update(macros).set({ sortOrder: 1 }).where(eq(macros.id, last.id));
    await testApp.database.insert(protocolMacros).values({ macroId: last.id, protocolId: zulu.id });
    for (const [view, ids, count] of [
      ["protocol", [zulu.id, alpha.id], "compatibleMacroCount"],
      ["macro", [last.id, first.id], "compatibleProtocolCount"],
    ] as const) {
      const picker = await search().query({ view }).expect(StatusCodes.OK);
      expect(picker.body).toMatchObject({ data: ids.map((id) => ({ id })) });
      expect(picker.text).not.toContain(count);
      const page = await search()
        .query({ view, page: 1, fields: view === "macro" ? "summary" : undefined })
        .expect(StatusCodes.OK);
      expect(page.body).toMatchObject({
        data: {
          items: [
            { id: ids[0], [count]: 1 },
            { id: ids[1], [count]: 0 },
          ],
        },
      });
    }
  });

  it("applies the ordered macro sort criteria before paging", async () => {
    const list = vi.spyOn(testApp.module.get(ListMacrosUseCase), "executePaginated");
    await search()
      .query(
        "view=macro&page=1&sort[0][field]=protocols&sort[0][direction]=desc&sort[1][field]=name&sort[1][direction]=asc",
      )
      .expect(StatusCodes.OK);
    expect(list).toHaveBeenCalledWith(
      1,
      20,
      expect.objectContaining({
        sort: [
          { field: "protocols", direction: "desc" },
          { field: "name", direction: "asc" },
        ],
      }),
    );
  });

  it("honours workbook scope and retains totals past the end", async () => {
    await testApp.createWorkbook({
      name: "open",
      visibility: "public",
      createdBy: await testApp.createTestUser(),
    });
    const mine = await search()
      .query({ view: "workbook", scope: "related", visibility: "public" })
      .expect(StatusCodes.OK);
    expect(mine.body).toEqual({ view: "workbook", data: [] });
    const page = await search()
      .query(
        "view=workbook&scope=all&visibility[0]=private&visibility[1]=public&page=5&pageSize=10&sort[0][field]=usedBy&sort[0][direction]=desc",
      )
      .expect(StatusCodes.OK);
    expect(page.body).toMatchObject({
      data: { items: [], totalCount: 1, totalPages: 1, page: 5, pageSize: 10 },
    });
  });

  it.each(["execute", "executePaginated"] as const)(
    "returns 500 on a failed list %s",
    async (method) => {
      vi.spyOn(testApp.module.get(ListWorkbooksUseCase), method).mockResolvedValue(
        failure(AppError.internal("db unavailable")),
      );
      await search()
        .query({ view: "workbook", page: method === "execute" ? undefined : 1 })
        .expect(StatusCodes.INTERNAL_SERVER_ERROR);
    },
  );

  it("uses explicit related scope and rejects retired aliases", async () => {
    const other = await testApp.createTestUser();
    for (const [createdBy, name] of [
      [userId, "Related"],
      [other, "Unrelated"],
    ] as const) {
      await testApp.createExperiment({
        name,
        userId: createdBy,
        visibility: "public",
        status: "active",
      });
      await testApp.createProtocol({ name, createdBy, visibility: "public" });
      await testApp.createMacro({ name, createdBy, visibility: "public" });
      await testApp.createWorkbook({ name, createdBy, visibility: "public" });
    }
    for (const [view, filter] of [
      ["experiment", "member"],
      ["protocol", "my"],
      ["macro", "my"],
      ["workbook", "my"],
    ] as const) {
      const current = await search().query({ view, scope: "related" }).expect(StatusCodes.OK);
      expect(current.body).toMatchObject({ view, data: [{ name: "Related" }] });
      await search().query({ view, filter }).expect(StatusCodes.BAD_REQUEST);
    }
  });

  it.each([
    "view=workbook&page=0",
    "view=workbook&visibility=hidden",
    "view=macro&language=unknown",
    "view=protocol&family=mobile",
    "view=macro&status=active",
    "view=experiment&sort[0][field]=language&sort[0][direction]=asc",
    "view=protocol&limit=1",
    "types=unknown",
  ])(
    "rejects an invalid combination instead of falling back to global search (%s)",
    async (options) => {
      await search()
        .query("query=plants&" + options)
        .expect(StatusCodes.BAD_REQUEST);
    },
  );

  it("clearing a list term keeps the reader's access and filters", async () => {
    const other = await testApp.createTestUser();
    await testApp.createExperiment({ name: "Hidden", userId: other, visibility: "private" });
    await testApp.createExperiment({ name: "Visible", userId, visibility: "private" });
    await testApp.createExperiment({ name: "Excluded", userId, visibility: "public" });
    const response = await search()
      .query("view=experiment&query=%20%20&visibility=private&page=1")
      .expect(StatusCodes.OK);
    expect(response.body).toMatchObject({
      view: "experiment",
      data: { items: [{ name: "Visible" }], totalCount: 1 },
    });
  });

  it("returns 400 when the global query param is missing", async () => {
    await testApp
      .get(testApp.resolveOrpcPath(contract.search.globalSearch))
      .withAuth(userId)
      .expect(StatusCodes.BAD_REQUEST);
  });
});
