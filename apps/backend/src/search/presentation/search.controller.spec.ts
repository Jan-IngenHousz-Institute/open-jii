import { StatusCodes } from "http-status-codes";

import { contract } from "@repo/api/contract";
import type { GlobalSearchResponse } from "@repo/api/domains/search/search.schema";

import { TestHarness } from "../../test/test-harness";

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

  it.each([undefined, "Greencanopy"])(
    "matches list rows and metadata for query %j",
    async (query) => {
      const name = "Greencanopy";
      await testApp.createExperiment({ name, userId, status: "active" });
      await testApp.createMacro({ name, createdBy: userId });
      await testApp.createWorkbook({ name, createdBy: userId });
      await testApp.createProtocol({ name, createdBy: userId });
      await testApp.createIotDevice({ name, createdBy: userId });
      const organizationId = await testApp.createOrganization(name, { visibility: "public" });
      await testApp.addOrganizationMember(organizationId, userId, "member");

      for (const [view, procedure, options] of [
        ["experiment", contract.experiments.listExperiments, {}],
        ["experiment", contract.experiments.listExperiments, { page: 1, scope: "all" }],
        ["protocol", contract.protocols.listProtocols, {}],
        ["protocol", contract.protocols.listProtocols, { page: 1 }],
        ["macro", contract.macros.listMacros, { fields: "summary" }],
        ["workbook", contract.workbooks.listWorkbooks, {}],
        ["device", contract.iot.listIotDevices, {}],
        ["macro", contract.macros.listMacros, { fields: "summary", page: 1 }],
        ["workbook", contract.workbooks.listWorkbooks, { page: 1 }],
        ["device", contract.iot.listIotDevices, { page: 1 }],
        ["organization", contract.organizations.listOrganizations, {}],
        ["organization", contract.organizations.listOrganizations, { scope: "related" }],
      ] as const) {
        const expected = await testApp
          .get(testApp.resolveOrpcPath(procedure))
          .withAuth(userId)
          .query({ search: query, ...options })
          .expect(StatusCodes.OK);
        const response = await search()
          .query({ query, view, ...options })
          .expect(StatusCodes.OK);
        expect(response.body).toEqual({ view, data: expected.body as unknown });
        expect(response.text).toContain(name);
        if (view === "organization") {
          expect(response.body).toMatchObject({
            data: {
              organizations: [
                expect.objectContaining({ id: organizationId, membershipStatus: "member" }),
              ],
            },
          });
        }
        if (view === "macro") expect(response.text).not.toContain('"code":');
      }
    },
  );

  it("only accepts the old scope aliases on the original list routes", async () => {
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
    for (const [view, procedure, filter] of [
      ["experiment", contract.experiments.listExperiments, "member"],
      ["protocol", contract.protocols.listProtocols, "my"],
      ["macro", contract.macros.listMacros, "my"],
      ["workbook", contract.workbooks.listWorkbooks, "my"],
    ] as const) {
      const legacy = await testApp
        .get(testApp.resolveOrpcPath(procedure))
        .withAuth(userId)
        .query({ filter })
        .expect(StatusCodes.OK);
      const data: unknown = legacy.body;
      expect(data).toMatchObject([{ name: "Related" }]);
      const current = await search().query({ view, scope: "related" }).expect(StatusCodes.OK);
      expect(current.body).toEqual({ view, data });
      await search().query({ view, filter }).expect(StatusCodes.BAD_REQUEST);
    }
  });

  it.each([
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
