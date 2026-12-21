import { faker } from "@faker-js/faker";
import { StatusCodes } from "http-status-codes";
import { z } from "zod";

import { FEATURE_FLAGS } from "@repo/analytics";
import { contract } from "@repo/api/contract";
import type { WorkbookPaginatedList } from "@repo/api/domains/workbook/workbook.schema";
import { zRowRevision } from "@repo/api/shared/revision";
import { eq, experiments, resourceGrants, workbookVersions } from "@repo/database";

import { AuthorizationService } from "../../authorization/authorization.service";
import { AnalyticsAdapter } from "../../common/modules/analytics/analytics.adapter";
import { success, failure, AppError } from "../../common/utils/fp-utils";
import { TestHarness } from "../../test/test-harness";
import type { MockAnalyticsAdapter, SuperTestResponse } from "../../test/test-harness";
import { CreateWorkbookUseCase } from "../application/use-cases/create-workbook/create-workbook";
import { DeleteWorkbookUseCase } from "../application/use-cases/delete-workbook/delete-workbook";
import { GetWorkbookVersionUseCase } from "../application/use-cases/get-workbook-version/get-workbook-version";
import { GetWorkbookUseCase } from "../application/use-cases/get-workbook/get-workbook";
import { ListWorkbookVersionsUseCase } from "../application/use-cases/list-workbook-versions/list-workbook-versions";
import { ListWorkbooksUseCase } from "../application/use-cases/list-workbooks/list-workbooks";
import { PublishIfDriftedUseCase } from "../application/use-cases/publish-if-drifted/publish-if-drifted";
import { UpdateWorkbookUseCase } from "../application/use-cases/update-workbook/update-workbook";
import type { WorkbookVersionDto } from "../core/models/workbook-version.model";
import type { WorkbookDto } from "../core/models/workbook.model";

// Inferred from the contract's output schema, so any drift in the envelope fails here.
type WorkbookPage = WorkbookPaginatedList;

describe("WorkbookController", () => {
  const testApp = TestHarness.App;
  let testUserId: string;
  let createWorkbookUseCase: CreateWorkbookUseCase;
  let getWorkbookUseCase: GetWorkbookUseCase;
  let listWorkbooksUseCase: ListWorkbooksUseCase;
  let updateWorkbookUseCase: UpdateWorkbookUseCase;
  let deleteWorkbookUseCase: DeleteWorkbookUseCase;
  let listWorkbookVersionsUseCase: ListWorkbookVersionsUseCase;
  let getWorkbookVersionUseCase: GetWorkbookVersionUseCase;

  beforeAll(async () => {
    await testApp.setup({ mock: { AnalyticsAdapter: true } });
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    testUserId = await testApp.createTestUser({});

    createWorkbookUseCase = testApp.module.get(CreateWorkbookUseCase);
    getWorkbookUseCase = testApp.module.get(GetWorkbookUseCase);
    listWorkbooksUseCase = testApp.module.get(ListWorkbooksUseCase);
    updateWorkbookUseCase = testApp.module.get(UpdateWorkbookUseCase);
    deleteWorkbookUseCase = testApp.module.get(DeleteWorkbookUseCase);
    listWorkbookVersionsUseCase = testApp.module.get(ListWorkbookVersionsUseCase);
    getWorkbookVersionUseCase = testApp.module.get(GetWorkbookVersionUseCase);
    // Authorization is enforced by the @CanAccess route guard against the real
    // DB; these controller tests mock the use-cases with synthetic ids, so allow
    // the guard here. Guard behavior itself is covered by authorization.service.spec.
    vi.spyOn(testApp.module.get(AuthorizationService), "can").mockResolvedValue({
      allow: true,
      reason: "org-role",
      organizationId: null,
    });
  });

  afterEach(() => {
    testApp.afterEach();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  const mockWorkbook = (overrides?: Partial<WorkbookDto>): WorkbookDto => ({
    revision: "1",
    id: faker.string.uuid(),
    name: "Test Workbook",
    description: "A test workbook",
    cells: [],
    metadata: {},
    organizationId: null,
    forkedFrom: null,
    visibility: "public",
    createdBy: testUserId,
    createdByName: faker.person.fullName(),
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  });

  describe("createWorkbook", () => {
    it("should successfully create a workbook", async () => {
      const mock = mockWorkbook();
      vi.spyOn(createWorkbookUseCase, "execute").mockResolvedValue(success(mock));

      const response = await testApp
        .post(testApp.resolveOrpcPath(contract.workbooks.createWorkbook))
        .withAuth(testUserId)
        .send({ name: "Test Workbook", description: "A test workbook" })
        .expect(StatusCodes.CREATED);

      expect(response.body).toMatchObject({
        name: "Test Workbook",
        description: "A test workbook",
        createdBy: testUserId,
      });
      expect(response.body).toHaveProperty("id");
    });

    it("should reject invalid body (missing name)", async () => {
      await testApp
        .post(testApp.resolveOrpcPath(contract.workbooks.createWorkbook))
        .withAuth(testUserId)
        .send({ description: "No name" })
        .expect(StatusCodes.BAD_REQUEST);
    });

    it("should return 500 when use case fails", async () => {
      vi.spyOn(createWorkbookUseCase, "execute").mockResolvedValue(
        failure(AppError.internal("Database error")),
      );

      await testApp
        .post(testApp.resolveOrpcPath(contract.workbooks.createWorkbook))
        .withAuth(testUserId)
        .send({ name: "Test" })
        .expect(StatusCodes.INTERNAL_SERVER_ERROR);
    });

    it("should return 401 without auth", async () => {
      await testApp
        .post(testApp.resolveOrpcPath(contract.workbooks.createWorkbook))
        .withoutAuth()
        .send({ name: "Test" })
        .expect(StatusCodes.UNAUTHORIZED);
    });
  });

  describe("getWorkbook", () => {
    it("should return a workbook by ID", async () => {
      const mock = mockWorkbook();
      vi.spyOn(getWorkbookUseCase, "execute").mockResolvedValue(success(mock));

      const path = testApp.resolveOrpcPath(contract.workbooks.getWorkbook, { id: mock.id });
      const response = await testApp.get(path).withAuth(testUserId).expect(StatusCodes.OK);

      expect(response.body).toMatchObject({
        id: mock.id,
        name: mock.name,
      });
    });

    it("should return 404 for non-existent workbook", async () => {
      vi.spyOn(getWorkbookUseCase, "execute").mockResolvedValue(
        failure(AppError.notFound("Workbook not found")),
      );

      const id = faker.string.uuid();
      const path = testApp.resolveOrpcPath(contract.workbooks.getWorkbook, { id });
      await testApp.get(path).withAuth(testUserId).expect(StatusCodes.NOT_FOUND);
    });
  });

  describe("listWorkbooks", () => {
    it("should return a list of workbooks", async () => {
      const mocks = [mockWorkbook(), mockWorkbook({ name: "Second Workbook" })];
      vi.spyOn(listWorkbooksUseCase, "execute").mockResolvedValue(success(mocks));

      const response = await testApp
        .get(testApp.resolveOrpcPath(contract.workbooks.listWorkbooks))
        .withAuth(testUserId)
        .expect(StatusCodes.OK);

      expect(response.body).toHaveLength(2);
    });

    it("maps the deprecated filter=my alias to scope=related", async () => {
      const executeSpy = vi.spyOn(listWorkbooksUseCase, "execute").mockResolvedValue(success([]));

      await testApp
        .get(testApp.resolveOrpcPath(contract.workbooks.listWorkbooks))
        .query({ search: "test", filter: "my" })
        .withAuth(testUserId)
        .expect(StatusCodes.OK);

      expect(executeSpy).toHaveBeenCalledWith({
        search: "test",
        scope: "related",
        userId: testUserId,
      });
    });

    it("lets an explicit scope win over the deprecated filter alias", async () => {
      const executeSpy = vi.spyOn(listWorkbooksUseCase, "execute").mockResolvedValue(success([]));

      await testApp
        .get(testApp.resolveOrpcPath(contract.workbooks.listWorkbooks))
        .query({ filter: "my", scope: "all" })
        .withAuth(testUserId)
        .expect(StatusCodes.OK);

      expect(executeSpy).toHaveBeenCalledWith({
        search: undefined,
        scope: "all",
        userId: testUserId,
      });
    });

    it("passes explicit sorting to the list use case", async () => {
      const executeSpy = vi.spyOn(listWorkbooksUseCase, "execute").mockResolvedValue(success([]));

      await testApp
        .get(testApp.resolveOrpcPath(contract.workbooks.listWorkbooks))
        .query({
          "sort[0][field]": "usedBy",
          "sort[0][direction]": "desc",
          "sort[1][field]": "name",
          "sort[1][direction]": "asc",
        })
        .withAuth(testUserId)
        .expect(StatusCodes.OK);

      expect(executeSpy).toHaveBeenCalledWith({
        search: undefined,
        scope: "all",
        userId: testUserId,
        sort: [
          { field: "usedBy", direction: "desc" },
          { field: "name", direction: "asc" },
        ],
      });
    });

    it("passes the indexed visibility array the web client sends", async () => {
      const executeSpy = vi
        .spyOn(listWorkbooksUseCase, "executePaginated")
        .mockResolvedValue(success({ items: [], totalCount: 0, activityAvailable: false }));

      await testApp
        .get(testApp.resolveOrpcPath(contract.workbooks.listWorkbooks))
        .query("visibility[0]=private&visibility[1]=public&page=1")
        .withAuth(testUserId)
        .expect(StatusCodes.OK);

      expect(executeSpy).toHaveBeenCalledWith(
        1,
        expect.any(Number),
        expect.objectContaining({ visibilities: ["private", "public"] }),
      );
    });

    it("accepts a single visibility value", async () => {
      const executeSpy = vi.spyOn(listWorkbooksUseCase, "execute").mockResolvedValue(success([]));

      await testApp
        .get(testApp.resolveOrpcPath(contract.workbooks.listWorkbooks))
        .query({ visibility: "public" })
        .withAuth(testUserId)
        .expect(StatusCodes.OK);

      expect(executeSpy).toHaveBeenCalledWith(
        expect.objectContaining({ visibilities: ["public"] }),
      );
    });

    it("rejects an unknown visibility", async () => {
      await testApp
        .get(testApp.resolveOrpcPath(contract.workbooks.listWorkbooks))
        .query({ visibility: "hidden" })
        .withAuth(testUserId)
        .expect(StatusCodes.BAD_REQUEST);
    });
  });

  describe("listWorkbooks paginated", () => {
    it("returns the page envelope with totals", async () => {
      for (const name of ["Alpha", "Bravo", "Charlie"]) {
        await testApp.createWorkbook({ name, createdBy: testUserId, visibility: "public" });
      }

      const response: SuperTestResponse<WorkbookPage> = await testApp
        .get(testApp.resolveOrpcPath(contract.workbooks.listWorkbooks))
        .query({ page: 1, pageSize: 2 })
        .withAuth(testUserId)
        .expect(StatusCodes.OK);

      expect(response.body.items).toHaveLength(2);
      expect(response.body.page).toBe(1);
      expect(response.body.pageSize).toBe(2);
      expect(response.body.totalPages).toBe(2);
      expect(response.body.totalCount).toBe(3);
    });

    it("returns a bare array when no page is sent, not a defaulted envelope", async () => {
      await testApp.createWorkbook({
        name: "Solo",
        createdBy: testUserId,
        visibility: "public",
      });

      const response: SuperTestResponse<unknown> = await testApp
        .get(testApp.resolveOrpcPath(contract.workbooks.listWorkbooks))
        .withAuth(testUserId)
        .expect(StatusCodes.OK);

      expect(Array.isArray(response.body)).toBe(true);
      expect(response.body).toHaveLength(1);
    });

    it("defaults pageSize once a page is requested without one", async () => {
      await testApp.createWorkbook({
        name: "Solo",
        createdBy: testUserId,
        visibility: "public",
      });

      const response: SuperTestResponse<WorkbookPage> = await testApp
        .get(testApp.resolveOrpcPath(contract.workbooks.listWorkbooks))
        .query({ page: 1 })
        .withAuth(testUserId)
        .expect(StatusCodes.OK);

      expect(response.body.page).toBe(1);
      expect(response.body.pageSize).toBe(20);
      expect(response.body.totalCount).toBe(1);
    });

    it("returns an empty page with real totals past the end", async () => {
      await testApp.createWorkbook({
        name: "Only one",
        createdBy: testUserId,
        visibility: "public",
      });

      const response: SuperTestResponse<WorkbookPage> = await testApp
        .get(testApp.resolveOrpcPath(contract.workbooks.listWorkbooks))
        .query({ page: 5, pageSize: 10 })
        .withAuth(testUserId)
        .expect(StatusCodes.OK);

      expect(response.body.items).toEqual([]);
      expect(response.body.totalCount).toBe(1);
      expect(response.body.totalPages).toBe(1);
    });

    it("rejects a page below one", async () => {
      await testApp
        .get(testApp.resolveOrpcPath(contract.workbooks.listWorkbooks))
        .query({ page: 0 })
        .withAuth(testUserId)
        .expect(StatusCodes.BAD_REQUEST);
    });

    it("returns 500 when the paginated use case fails", async () => {
      vi.spyOn(listWorkbooksUseCase, "executePaginated").mockResolvedValue(
        failure(AppError.internal("Database error")),
      );

      await testApp
        .get(testApp.resolveOrpcPath(contract.workbooks.listWorkbooks))
        .query({ page: 1 })
        .withAuth(testUserId)
        .expect(StatusCodes.INTERNAL_SERVER_ERROR);
    });

    it("should return 500 when use case fails", async () => {
      vi.spyOn(listWorkbooksUseCase, "execute").mockResolvedValue(
        failure(AppError.internal("Database error")),
      );

      await testApp
        .get(testApp.resolveOrpcPath(contract.workbooks.listWorkbooks))
        .withAuth(testUserId)
        .expect(StatusCodes.INTERNAL_SERVER_ERROR);
    });
  });

  it("accepts only one concurrent workbook save per revision", async () => {
    const userId = await testApp.createTestUser();
    const resource = await testApp.createWorkbook({ createdBy: userId, name: "Original" });
    expect(resource.revision).toBe("1");
    const path = testApp.resolveOrpcPath(contract.workbooks.updateWorkbook, { id: resource.id });
    const update = (name: string | undefined, expectedRevision?: string) =>
      testApp.patch(path).withAuth(userId).send({ name, expectedRevision });
    await update(undefined, "1").expect(400);
    const results = await Promise.all([update("First", "1"), update("Second", "1")]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(results.find((r) => r.status === 409)?.body).toMatchObject({
      code: "stale_source",
      message: expect.stringMatching(/Refresh/) as unknown,
    });
    const read = z.object({ name: z.string(), revision: zRowRevision });
    const winner = read.parse(results.find((r) => r.status === 200)?.body);
    expect(winner.revision).toBe("2");
    await update("Invalid", "999999999999999999999999").expect(409);
    expect(read.parse((await testApp.get(path).withAuth(userId).expect(200)).body)).toEqual(winner);
    expect(read.parse((await update("Legacy").expect(200)).body).revision).toBe("3");
  });
  describe("updateWorkbook", () => {
    it("should update a workbook", async () => {
      // Create a real workbook owned by the caller so the @CanAccess guard
      // (which resolves ownership from the DB) authorizes the request.
      const workbook = await testApp.createWorkbook({ name: "Original", createdBy: testUserId });
      const mock = mockWorkbook({ id: workbook.id, name: "Updated Name" });
      vi.spyOn(updateWorkbookUseCase, "execute").mockResolvedValue(success(mock));

      const path = testApp.resolveOrpcPath(contract.workbooks.updateWorkbook, { id: workbook.id });
      const response = await testApp
        .patch(path)
        .withAuth(testUserId)
        .send({ name: "Updated Name" })
        .expect(StatusCodes.OK);

      expect(response.body).toMatchObject({ name: "Updated Name" });
    });

    it("should return 404 for non-existent workbook", async () => {
      vi.spyOn(updateWorkbookUseCase, "execute").mockResolvedValue(
        failure(AppError.notFound("Workbook not found")),
      );

      const id = faker.string.uuid();
      const path = testApp.resolveOrpcPath(contract.workbooks.updateWorkbook, { id });
      await testApp
        .patch(path)
        .withAuth(testUserId)
        .send({ name: "Nope" })
        .expect(StatusCodes.NOT_FOUND);
    });
  });

  describe("workbook usage", () => {
    let analytics: MockAnalyticsAdapter;
    beforeEach(() => {
      vi.spyOn(testApp.module.get(AuthorizationService), "can").mockRestore();
      analytics = testApp.module.get(AnalyticsAdapter);
    });

    afterEach(() => analytics.reset());

    it.each([
      { enabled: false, mixed: false },
      { enabled: true, mixed: false },
      { enabled: true, mixed: true },
    ])(
      "protects hidden attachments with flag $enabled and mixed usage $mixed",
      async ({ enabled, mixed }) => {
        analytics.setFlag(FEATURE_FLAGS.WORKBOOK_DELETION, enabled);
        const other = await testApp.createTestUser({});
        const { id } = await testApp.createWorkbook({ name: "Shared", createdBy: testUserId });
        const grant = await testApp.addResourceAdmin("workbook", id, other);
        const { experiment } = await testApp.createExperiment({
          name: "Hidden trial",
          userId: other,
        });
        if (mixed) {
          await testApp.createExperiment({ name: "Visible trial", userId: testUserId });
        }
        await testApp.database.update(experiments).set({ workbookId: id });

        const path = testApp.resolveOrpcPath(contract.workbooks.getWorkbook, { id });
        for (const userId of [other, testUserId]) {
          const response = await testApp.get(path).withAuth(userId).expect(StatusCodes.OK);
          const expected = { id, experimentCount: userId === other || mixed ? 1 : 0 };
          expect(response.body).toMatchObject(expected);
        }
        const refused = await testApp
          .delete(path)
          .withAuth(testUserId)
          .expect(StatusCodes.CONFLICT);
        expect(refused.body).toMatchObject({ message: "This workbook cannot be deleted." });
        expect(JSON.stringify(refused.body)).not.toContain(experiment.id);
        expect(JSON.stringify(refused.body)).not.toContain(experiment.name);
        expect(
          await testApp.database
            .select()
            .from(resourceGrants)
            .where(eq(resourceGrants.id, grant.id)),
        ).toHaveLength(1);
        expect(
          await testApp.database
            .select()
            .from(experiments)
            .where(eq(experiments.id, experiment.id)),
        ).toMatchObject([{ workbookId: id }]);
      },
    );

    it("requires the deletion flag for an attachment the manager can see", async () => {
      const { id } = await testApp.createWorkbook({ name: "In use", createdBy: testUserId });
      const { experiment } = await testApp.createExperiment({
        name: "My trial",
        userId: testUserId,
      });
      await testApp.database
        .update(experiments)
        .set({ workbookId: id })
        .where(eq(experiments.id, experiment.id));
      const path = testApp.resolveOrpcPath(contract.workbooks.deleteWorkbook, { id });
      await testApp.delete(path).withAuth(testUserId).expect(StatusCodes.CONFLICT);
      analytics.setFlag(FEATURE_FLAGS.WORKBOOK_DELETION, true);
      await testApp.delete(path).withAuth(testUserId).expect(StatusCodes.NO_CONTENT);
    });

    it("protects an archived attachment until detached, even when a historical pin remains", async () => {
      analytics.setFlag(FEATURE_FLAGS.WORKBOOK_DELETION, true);
      const { id } = await testApp.createWorkbook({ name: "Pinned", createdBy: testUserId });
      const [version] = await testApp.database
        .insert(workbookVersions)
        .values({ workbookId: id, version: 1, cells: [], createdBy: testUserId })
        .returning();
      const { experiment } = await testApp.createExperiment({
        name: "Archived",
        userId: testUserId,
        status: "archived",
      });
      await testApp.database
        .update(experiments)
        .set({ workbookId: id, workbookVersionId: version.id })
        .where(eq(experiments.id, experiment.id));
      const path = testApp.resolveOrpcPath(contract.workbooks.deleteWorkbook, { id });
      await testApp.delete(path).withAuth(testUserId).expect(StatusCodes.CONFLICT);
      await testApp.database
        .update(experiments)
        .set({ workbookId: null })
        .where(eq(experiments.id, experiment.id));
      await testApp.delete(path).withAuth(testUserId).expect(StatusCodes.NO_CONTENT);
    });
  });

  describe("deleteWorkbook", () => {
    it("should delete a workbook", async () => {
      // Create a real workbook owned by the caller so the @CanAccess guard
      // (which resolves ownership from the DB) authorizes the request.
      const workbook = await testApp.createWorkbook({ name: "WB", createdBy: testUserId });
      vi.spyOn(deleteWorkbookUseCase, "execute").mockResolvedValue(success(undefined));

      const path = testApp.resolveOrpcPath(contract.workbooks.deleteWorkbook, { id: workbook.id });
      await testApp.delete(path).withAuth(testUserId).expect(StatusCodes.NO_CONTENT);
    });

    it("should return 404 for non-existent workbook", async () => {
      vi.spyOn(deleteWorkbookUseCase, "execute").mockResolvedValue(
        failure(AppError.notFound("Workbook not found")),
      );

      const id = faker.string.uuid();
      const path = testApp.resolveOrpcPath(contract.workbooks.deleteWorkbook, { id });
      await testApp.delete(path).withAuth(testUserId).expect(StatusCodes.NOT_FOUND);
    });
  });

  describe("listWorkbookVersions", () => {
    const mockVersion = (overrides?: Partial<WorkbookVersionDto>): WorkbookVersionDto => ({
      id: faker.string.uuid(),
      workbookId: faker.string.uuid(),
      version: 1,
      cells: [],
      metadata: {},
      createdAt: new Date(),
      updatedAt: new Date(),
      createdBy: testUserId,
      entitySnapshots: { protocols: {}, macros: {} },
      ...overrides,
    });

    it("should list versions for a workbook", async () => {
      const versions = [mockVersion({ version: 2 }), mockVersion({ version: 1 })];
      vi.spyOn(listWorkbookVersionsUseCase, "execute").mockResolvedValue(success(versions));

      const workbookId = faker.string.uuid();
      const path = testApp.resolveOrpcPath(contract.workbooks.listWorkbookVersions, {
        id: workbookId,
      });
      const response = await testApp.get(path).withAuth(testUserId).expect(StatusCodes.OK);

      expect(response.body).toHaveLength(2);
      expect(response.body).toEqual(
        expect.arrayContaining([expect.objectContaining({ version: 2 })]),
      );
    });

    it("should return empty array for workbook with no versions", async () => {
      vi.spyOn(listWorkbookVersionsUseCase, "execute").mockResolvedValue(success([]));

      const workbookId = faker.string.uuid();
      const path = testApp.resolveOrpcPath(contract.workbooks.listWorkbookVersions, {
        id: workbookId,
      });
      const response = await testApp.get(path).withAuth(testUserId).expect(StatusCodes.OK);

      expect(response.body).toEqual([]);
    });

    it("should return 500 when use case fails", async () => {
      vi.spyOn(listWorkbookVersionsUseCase, "execute").mockResolvedValue(
        failure(AppError.internal("Database error")),
      );

      const workbookId = faker.string.uuid();
      const path = testApp.resolveOrpcPath(contract.workbooks.listWorkbookVersions, {
        id: workbookId,
      });
      await testApp.get(path).withAuth(testUserId).expect(StatusCodes.INTERNAL_SERVER_ERROR);
    });
  });

  describe("getWorkbookVersion", () => {
    const mockVersion = (overrides?: Partial<WorkbookVersionDto>): WorkbookVersionDto => ({
      id: faker.string.uuid(),
      workbookId: faker.string.uuid(),
      version: 1,
      cells: [],
      metadata: {},
      createdAt: new Date(),
      updatedAt: new Date(),
      createdBy: testUserId,
      entitySnapshots: { protocols: {}, macros: {} },
      ...overrides,
    });

    it("should return a specific version", async () => {
      const version = mockVersion();
      vi.spyOn(getWorkbookVersionUseCase, "execute").mockResolvedValue(success(version));

      const path = testApp.resolveOrpcPath(contract.workbooks.getWorkbookVersion, {
        id: version.workbookId,
        versionId: version.id,
      });
      const response = await testApp.get(path).withAuth(testUserId).expect(StatusCodes.OK);

      expect(response.body).toMatchObject({
        id: version.id,
        version: 1,
      });
    });

    it("should return 404 for non-existent version", async () => {
      vi.spyOn(getWorkbookVersionUseCase, "execute").mockResolvedValue(
        failure(AppError.notFound("Version not found")),
      );

      const path = testApp.resolveOrpcPath(contract.workbooks.getWorkbookVersion, {
        id: faker.string.uuid(),
        versionId: faker.string.uuid(),
      });
      await testApp.get(path).withAuth(testUserId).expect(StatusCodes.NOT_FOUND);
    });
  });

  describe("publishWorkbookVersion", () => {
    const publishedVersion = (workbookId: string): WorkbookVersionDto => ({
      id: faker.string.uuid(),
      workbookId,
      version: 2,
      cells: [],
      metadata: {},
      createdAt: new Date(),
      updatedAt: new Date(),
      createdBy: testUserId,
      entitySnapshots: { protocols: {}, macros: {} },
    });

    it("publishes the draft as the caller and returns the version", async () => {
      const workbookId = faker.string.uuid();
      const version = publishedVersion(workbookId);
      const execute = vi
        .spyOn(testApp.module.get(PublishIfDriftedUseCase), "execute")
        .mockResolvedValue(success(version));

      const path = testApp.resolveOrpcPath(contract.workbooks.publishWorkbookVersion, {
        id: workbookId,
      });
      const response = await testApp
        .post(path)
        .withAuth(testUserId)
        .send({ expectedRevision: "3" })
        .expect(StatusCodes.OK);

      expect(response.body).toMatchObject({ id: version.id, workbookId, version: 2 });
      expect(execute).toHaveBeenCalledWith(workbookId, testUserId, { expectedRevision: "3" });
    });

    it("should return 404 for non-existent workbook", async () => {
      vi.spyOn(testApp.module.get(PublishIfDriftedUseCase), "execute").mockResolvedValue(
        failure(AppError.notFound("Workbook not found")),
      );

      const path = testApp.resolveOrpcPath(contract.workbooks.publishWorkbookVersion, {
        id: faker.string.uuid(),
      });
      await testApp.post(path).withAuth(testUserId).expect(StatusCodes.NOT_FOUND);
    });

    it("refuses a Can view grantee on the workbook", async () => {
      vi.spyOn(testApp.module.get(AuthorizationService), "can").mockRestore();
      const execute = vi.spyOn(testApp.module.get(PublishIfDriftedUseCase), "execute");
      const viewerId = await testApp.createTestUser({});
      const workbook = await testApp.createWorkbook({
        name: "Viewed workbook",
        createdBy: testUserId,
        visibility: "private",
      });
      await testApp.addResourceGrant({
        resourceType: "workbook",
        resourceId: workbook.id,
        granteeType: "user",
        granteeId: viewerId,
        role: "viewer",
      });

      const path = testApp.resolveOrpcPath(contract.workbooks.publishWorkbookVersion, {
        id: workbook.id,
      });
      await testApp.post(path).withAuth(viewerId).expect(StatusCodes.FORBIDDEN);

      expect(execute).not.toHaveBeenCalled();
    });
  });

  // The pinned-version read is what the experiment design tab and the mobile flow
  // both depend on, and it is gated on the WORKBOOK — an experiment grant carries
  // nothing here. Runs against the real guard, so the mocked `can()` is restored.
  describe("getWorkbookVersion honours workbook visibility, not experiment access", () => {
    let granteeId: string;

    const versionFor = (workbookId: string): WorkbookVersionDto => ({
      id: faker.string.uuid(),
      workbookId,
      version: 1,
      cells: [],
      metadata: {},
      createdAt: new Date(),
      updatedAt: new Date(),
      createdBy: testUserId,
      entitySnapshots: { protocols: {}, macros: {} },
    });

    beforeEach(async () => {
      vi.spyOn(testApp.module.get(AuthorizationService), "can").mockRestore();
      granteeId = await testApp.createTestUser({});
      const { experiment } = await testApp.createExperiment({
        name: "Experiment with a workbook the grantee cannot read",
        userId: testUserId,
      });
      await testApp.addExperimentCollaborator(experiment.id, granteeId);
    });

    it("refuses a private workbook to an experiment collaborator who holds no grant on it", async () => {
      const workbook = await testApp.createWorkbook({
        name: "Private workbook",
        createdBy: testUserId,
        visibility: "private",
      });
      vi.spyOn(getWorkbookVersionUseCase, "execute").mockResolvedValue(
        success(versionFor(workbook.id)),
      );

      const path = testApp.resolveOrpcPath(contract.workbooks.getWorkbookVersion, {
        id: workbook.id,
        versionId: faker.string.uuid(),
      });
      await testApp.get(path).withAuth(granteeId).expect(StatusCodes.FORBIDDEN);
    });

    it("allows the same read once the workbook is public", async () => {
      const workbook = await testApp.createWorkbook({
        name: "Public workbook",
        createdBy: testUserId,
        visibility: "public",
      });
      const version = versionFor(workbook.id);
      vi.spyOn(getWorkbookVersionUseCase, "execute").mockResolvedValue(success(version));

      const path = testApp.resolveOrpcPath(contract.workbooks.getWorkbookVersion, {
        id: workbook.id,
        versionId: version.id,
      });
      const response = await testApp.get(path).withAuth(granteeId).expect(StatusCodes.OK);

      expect(response.body).toMatchObject({ id: version.id });
    });
  });

  /**
   * The route carries two ids and the guard only authorizes the workbook one, so the
   * version has to be looked up inside that workbook. Otherwise a caller could pair a
   * workbook they may read with a version id belonging to a private workbook they may
   * not, and be handed its cells and entity snapshots. Runs end to end against the
   * real use case and repository — mocking the use case would skip the lookup that
   * enforces this.
   */
  describe("getWorkbookVersion pairs the version with the workbook in the path", () => {
    const SECRET_CELL_TEXT = "private workbook cell content";
    const SECRET_SNAPSHOT_CODE = "private protocol snapshot code";

    beforeEach(() => {
      vi.spyOn(testApp.module.get(AuthorizationService), "can").mockRestore();
      vi.spyOn(getWorkbookVersionUseCase, "execute").mockRestore();
    });

    /** A real version row, so the lookup runs against real data rather than a stub. */
    async function seedVersion(workbookId: string, cellText: string, snapshotCode: string) {
      const created = await testApp.createWorkbookVersion({
        workbookId,
        version: 1,
        cells: [{ id: "md1", type: "markdown", content: cellText, isCollapsed: false }],
        metadata: {},
        entitySnapshots: {
          protocols: {
            [faker.string.uuid()]: { code: [{ step: snapshotCode }], family: "multispeq" },
          },
          macros: {},
        },
        createdBy: testUserId,
      });
      return created;
    }

    it("returns not-found for a version of a private workbook the caller cannot read", async () => {
      // A private workbook owned by somebody else, holding a version whose cells and
      // protocol snapshot are the content that must not escape.
      const strangerId = await testApp.createTestUser({});
      const privateWorkbook = await testApp.createWorkbook({
        name: "Private workbook holding a version",
        createdBy: strangerId,
        visibility: "private",
      });
      const secretVersion = await seedVersion(
        privateWorkbook.id,
        SECRET_CELL_TEXT,
        SECRET_SNAPSHOT_CODE,
      );

      // The workbook the caller is actually authorized for.
      const ownWorkbook = await testApp.createWorkbook({
        name: "Readable workbook",
        createdBy: testUserId,
      });

      const path = testApp.resolveOrpcPath(contract.workbooks.getWorkbookVersion, {
        id: ownWorkbook.id,
        versionId: secretVersion.id,
      });
      const response = await testApp.get(path).withAuth(testUserId).expect(StatusCodes.NOT_FOUND);

      const body = JSON.stringify(response.body);
      expect(body).not.toContain(SECRET_CELL_TEXT);
      expect(body).not.toContain(SECRET_SNAPSHOT_CODE);
      expect(body).not.toContain(privateWorkbook.id);
    });

    it("serves the version when it does belong to the workbook in the path", async () => {
      const ownWorkbook = await testApp.createWorkbook({
        name: "Readable workbook with a version",
        createdBy: testUserId,
      });
      const version = await seedVersion(ownWorkbook.id, "mine", "my snapshot");

      const path = testApp.resolveOrpcPath(contract.workbooks.getWorkbookVersion, {
        id: ownWorkbook.id,
        versionId: version.id,
      });
      const response = await testApp.get(path).withAuth(testUserId).expect(StatusCodes.OK);

      expect(response.body).toMatchObject({ id: version.id, workbookId: ownWorkbook.id });
    });
  });

  describe("authorization", () => {
    // Each guarded route must delegate to AuthorizationService.can() with the
    // resource/action declared by its @CanAccess decorator, and turn a denial
    // into a 403. Mocking can() to deny keeps this independent of the guard's
    // internal DB logic (covered by authorization.service.spec) and pins the
    // {resource, action} wiring, so a missing or wrong-action decorator fails
    // here.
    it.each([
      {
        name: "get workbook",
        action: "read",
        request: (id: string, userId: string) =>
          testApp
            .get(testApp.resolveOrpcPath(contract.workbooks.getWorkbook, { id }))
            .withAuth(userId),
      },
      {
        name: "update workbook",
        action: "update",
        request: (id: string, userId: string) =>
          testApp
            .patch(testApp.resolveOrpcPath(contract.workbooks.updateWorkbook, { id }))
            .withAuth(userId)
            .send({ name: "Blocked update" }),
      },
      {
        name: "delete workbook",
        action: "manage",
        request: (id: string, userId: string) =>
          testApp
            .delete(testApp.resolveOrpcPath(contract.workbooks.deleteWorkbook, { id }))
            .withAuth(userId),
      },
      {
        name: "set workbook visibility",
        action: "manage",
        request: (id: string, userId: string) =>
          testApp
            .patch(testApp.resolveOrpcPath(contract.workbooks.setVisibility, { id }))
            .withAuth(userId)
            .send({ visibility: "public" }),
      },
      {
        name: "publish workbook version",
        action: "update",
        request: (id: string, userId: string) =>
          testApp
            .post(testApp.resolveOrpcPath(contract.workbooks.publishWorkbookVersion, { id }))
            .withAuth(userId),
      },
      {
        name: "list workbook versions",
        action: "read",
        request: (id: string, userId: string) =>
          testApp
            .get(testApp.resolveOrpcPath(contract.workbooks.listWorkbookVersions, { id }))
            .withAuth(userId),
      },
      {
        name: "get workbook version",
        action: "read",
        request: (id: string, userId: string) =>
          testApp
            .get(
              testApp.resolveOrpcPath(contract.workbooks.getWorkbookVersion, {
                id,
                versionId: faker.string.uuid(),
              }),
            )
            .withAuth(userId),
      },
    ])("requires $action access to $name", async ({ action, request }) => {
      const canSpy = vi
        .spyOn(testApp.module.get(AuthorizationService), "can")
        .mockResolvedValue({ allow: false, reason: "forbidden", organizationId: null });
      const workbookId = faker.string.uuid();

      await request(workbookId, testUserId).expect(StatusCodes.FORBIDDEN);

      expect(canSpy).toHaveBeenCalledWith(testUserId, {
        resourceType: "workbook",
        resourceId: workbookId,
        action,
      });
    });

    it("returns 403 when creating a workbook in an organization the caller is not a member of", async () => {
      const organizationId = faker.string.uuid();
      const isOrgMemberSpy = vi
        .spyOn(testApp.module.get(AuthorizationService), "isOrgMember")
        .mockResolvedValue(false);

      await testApp
        .post(testApp.resolveOrpcPath(contract.workbooks.createWorkbook))
        .withAuth(testUserId)
        .send({ name: "Org workbook", organizationId })
        .expect(StatusCodes.FORBIDDEN);

      expect(isOrgMemberSpy).toHaveBeenCalledWith(testUserId, organizationId);
    });
  });
});
