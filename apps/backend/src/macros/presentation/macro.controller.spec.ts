import { faker } from "@faker-js/faker";
import { StatusCodes } from "http-status-codes";
import { z } from "zod";

import { FEATURE_FLAGS } from "@repo/analytics";
import { contract } from "@repo/api/contract";
import type { MacroProtocolList } from "@repo/api/domains/macro/macro.schema";
import { zRowRevision } from "@repo/api/shared/revision";
import { eq, macros, protocols, protocolMacros } from "@repo/database";

import { AuthorizationService } from "../../authorization/authorization.service";
import { AnalyticsAdapter } from "../../common/modules/analytics/analytics.adapter";
import { success, failure, AppError } from "../../common/utils/fp-utils";
import type { MockAnalyticsAdapter } from "../../test/mocks/adapters/analytics.adapter.mock";
import { TestHarness } from "../../test/test-harness";
import type { SuperTestResponse } from "../../test/test-harness";
import { CreateMacroUseCase } from "../application/use-cases/create-macro/create-macro";
import { DeleteMacroUseCase } from "../application/use-cases/delete-macro/delete-macro";
import { ExecuteMacroUseCase } from "../application/use-cases/execute-macro/execute-macro";
import { GetMacroUseCase } from "../application/use-cases/get-macro/get-macro";
import { ListMacrosUseCase } from "../application/use-cases/list-macros/list-macros";
import { UpdateMacroUseCase } from "../application/use-cases/update-macro/update-macro";
import type { MacroDto, CreateMacroDto, UpdateMacroDto } from "../core/models/macro.model";
import { generateHashedFilename } from "../core/models/macro.model";
import { MacroProtocolRepository } from "../core/repositories/macro-protocol.repository";

describe("MacroController", () => {
  const testApp = TestHarness.App;
  let testUserId: string;
  let analyticsAdapter: MockAnalyticsAdapter;
  let createMacroUseCase: CreateMacroUseCase;
  let executeMacroUseCase: ExecuteMacroUseCase;
  let getMacroUseCase: GetMacroUseCase;
  let listMacrosUseCase: ListMacrosUseCase;
  let updateMacroUseCase: UpdateMacroUseCase;
  let deleteMacroUseCase: DeleteMacroUseCase;

  beforeAll(async () => {
    await testApp.setup({ mock: { AnalyticsAdapter: true } });
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    testUserId = await testApp.createTestUser({});

    // Get use case instances for mocking
    analyticsAdapter = testApp.module.get(AnalyticsAdapter);
    createMacroUseCase = testApp.module.get(CreateMacroUseCase);
    executeMacroUseCase = testApp.module.get(ExecuteMacroUseCase);
    getMacroUseCase = testApp.module.get(GetMacroUseCase);
    listMacrosUseCase = testApp.module.get(ListMacrosUseCase);
    updateMacroUseCase = testApp.module.get(UpdateMacroUseCase);
    deleteMacroUseCase = testApp.module.get(DeleteMacroUseCase);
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

  describe("createMacro", () => {
    it("should successfully create a macro", async () => {
      // Arrange
      const macroData: CreateMacroDto = {
        name: "Test Macro",
        description: "Test Description",
        language: "python",
        code: "cHl0aG9uIGNvZGU=", // base64 encoded "python code"
      };

      const macroId = faker.string.uuid();

      const mockMacro: MacroDto = {
        revision: "1",
        id: macroId,
        name: macroData.name,
        filename: generateHashedFilename(macroId),
        description: macroData.description ?? "",
        language: macroData.language,
        code: macroData.code,
        sortOrder: null,
        forkedFrom: null,
        organizationId: null,
        visibility: "public",
        createdBy: testUserId,
        createdAt: new Date(),
        updatedAt: new Date(),
        createdByName: faker.person.fullName(),
      };

      vi.spyOn(createMacroUseCase, "execute").mockResolvedValue(success(mockMacro));

      // Act
      const response = await testApp
        .post(testApp.resolveOrpcPath(contract.macros.createMacro))
        .withAuth(testUserId)
        .send(macroData)
        .expect(StatusCodes.CREATED);

      // Assert
      expect(response.body).toHaveProperty("id");
      expect(response.body).toMatchObject({
        name: macroData.name,
        description: macroData.description,
        language: macroData.language,
        createdBy: testUserId,
      });
    });

    it("should handle validation errors", async () => {
      // Arrange
      const invalidData = {
        // Missing required name field
        description: "Test Description",
        language: "python",
      };

      // Act & Assert
      await testApp
        .post(testApp.resolveOrpcPath(contract.macros.createMacro))
        .withAuth(testUserId)
        .send(invalidData)
        .expect(StatusCodes.BAD_REQUEST);
    });

    it("should return 409 when a macro with the same name already exists", async () => {
      // Arrange
      const macroData: CreateMacroDto = {
        name: "Test Macro",
        description: "Test Description",
        language: "python",
        code: "cHl0aG9uIGNvZGU=",
      };

      vi.spyOn(createMacroUseCase, "execute").mockResolvedValue(
        failure(AppError.conflict("A macro with this name already exists")),
      );

      // Act
      const response = await testApp
        .post(testApp.resolveOrpcPath(contract.macros.createMacro))
        .withAuth(testUserId)
        .send(macroData)
        .expect(StatusCodes.CONFLICT);

      // Assert
      expect(response.body).toMatchObject({
        message: "A macro with this name already exists",
      });
    });

    it("should handle use case failure", async () => {
      // Arrange
      const macroData: CreateMacroDto = {
        name: "Test Macro",
        description: "Test Description",
        language: "python",
        code: "cHl0aG9uIGNvZGU=",
      };

      vi.spyOn(createMacroUseCase, "execute").mockResolvedValue(
        failure(AppError.internal("Database error")),
      );

      // Act & Assert
      await testApp
        .post(testApp.resolveOrpcPath(contract.macros.createMacro))
        .withAuth(testUserId)
        .send(macroData)
        .expect(StatusCodes.INTERNAL_SERVER_ERROR);
    });

    it("should require authentication", async () => {
      // Arrange
      const macroData = {
        name: "Test Macro",
        description: "Test Description",
        language: "python",
      };

      // Act & Assert
      await testApp
        .post(testApp.resolveOrpcPath(contract.macros.createMacro))
        .send(macroData)
        .expect(StatusCodes.UNAUTHORIZED);
    });
  });

  describe("getMacro", () => {
    it("should successfully get a macro", async () => {
      // Arrange
      const macroId = faker.string.uuid();
      const mockMacro: MacroDto = {
        revision: "1",
        id: macroId,
        name: "Test Macro",
        filename: generateHashedFilename(macroId),
        description: "Test Description",
        language: "python",
        code: "cHl0aG9uIGNvZGU=",
        sortOrder: null,
        forkedFrom: null,
        organizationId: null,
        visibility: "public",
        createdBy: testUserId,
        createdAt: new Date(),
        updatedAt: new Date(),
        createdByName: "Test User",
      };

      vi.spyOn(getMacroUseCase, "execute").mockResolvedValue(success(mockMacro));

      // Act
      const response = await testApp
        .get(testApp.resolveOrpcPath(contract.macros.getMacro, { id: mockMacro.id }))
        .withAuth(testUserId)
        .expect(StatusCodes.OK);

      // Assert
      expect(response.body).toMatchObject({
        id: mockMacro.id,
        name: mockMacro.name,
        description: mockMacro.description,
        language: mockMacro.language,
        createdBy: mockMacro.createdBy,
        createdByName: mockMacro.createdByName,
      });
      expect("createdAt" in (response.body as Record<string, unknown>)).toBe(true);
      expect("updatedAt" in (response.body as Record<string, unknown>)).toBe(true);
    });

    it("should handle macro not found", async () => {
      // Arrange
      const macroId = faker.string.uuid();
      vi.spyOn(getMacroUseCase, "execute").mockResolvedValue(
        failure(AppError.notFound("Macro not found")),
      );

      // Act & Assert
      await testApp
        .get(testApp.resolveOrpcPath(contract.macros.getMacro, { id: macroId }))
        .withAuth(testUserId)
        .expect(StatusCodes.NOT_FOUND);
    });

    it("should require authentication", async () => {
      // Act & Assert
      await testApp
        .get(testApp.resolveOrpcPath(contract.macros.getMacro, { id: faker.string.uuid() }))
        .expect(StatusCodes.UNAUTHORIZED);
    });
  });

  it("keeps the default array order without counts and includes counts only for pages", async () => {
    const alpha = await testApp.createMacro({ name: "Alpha", createdBy: testUserId });
    const zulu = await testApp.createMacro({ name: "Zulu", createdBy: testUserId });
    await testApp.database.update(macros).set({ sortOrder: 1 }).where(eq(macros.id, zulu.id));
    const compatible = await testApp.createProtocol({ name: "Compatible", createdBy: testUserId });
    await testApp.database.insert(protocolMacros).values({
      macroId: zulu.id,
      protocolId: compatible.id,
    });
    const path = testApp.resolveOrpcPath(contract.macros.listMacros);

    const array: SuperTestResponse<{ id: string }[]> = await testApp
      .get(path)
      .withAuth(testUserId)
      .expect(StatusCodes.OK);

    expect(array.body.map((item) => item.id)).toEqual([zulu.id, alpha.id]);
    for (const item of array.body) {
      expect(item).not.toHaveProperty("compatibleProtocolCount");
    }

    const page: SuperTestResponse<{ items: { id: string; compatibleProtocolCount: number }[] }> =
      await testApp
        .get(path)
        .query({ page: 1, fields: "summary" })
        .withAuth(testUserId)
        .expect(StatusCodes.OK);

    expect(page.body.items.map((item) => [item.id, item.compatibleProtocolCount])).toEqual([
      [zulu.id, 1],
      [alpha.id, 0],
    ]);
  });

  describe("listMacros paginated", () => {
    it("returns the page envelope when a page is requested", async () => {
      const response = await testApp
        .get(testApp.resolveOrpcPath(contract.macros.listMacros))
        .query({ page: 1, pageSize: 10 })
        .withAuth(testUserId)
        .expect(StatusCodes.OK);

      expect(response.body).toMatchObject({ page: 1, pageSize: 10, items: [] });
    });

    it("passes an explicit sort from the query string to the use case", async () => {
      const spy = vi.spyOn(listMacrosUseCase, "executePaginated");

      await testApp
        .get(testApp.resolveOrpcPath(contract.macros.listMacros))
        .query({
          page: 1,
          "sort[0][field]": "protocols",
          "sort[0][direction]": "desc",
          "sort[1][field]": "name",
          "sort[1][direction]": "asc",
        })
        .withAuth(testUserId)
        .expect(StatusCodes.OK);

      expect(spy).toHaveBeenCalledWith(
        1,
        expect.any(Number),
        expect.objectContaining({
          sort: [
            { field: "protocols", direction: "desc" },
            { field: "name", direction: "asc" },
          ],
        }),
      );
    });

    it("passes the indexed language and visibility arrays the web client sends", async () => {
      const spy = vi
        .spyOn(listMacrosUseCase, "executePaginated")
        .mockResolvedValue(success({ items: [], totalCount: 0, activityAvailable: false }));

      await testApp
        .get(testApp.resolveOrpcPath(contract.macros.listMacros))
        .query("language[0]=r&language[1]=javascript&visibility[0]=private&page=1")
        .withAuth(testUserId)
        .expect(StatusCodes.OK);

      expect(spy).toHaveBeenCalledWith(
        1,
        expect.any(Number),
        expect.objectContaining({
          languages: ["r", "javascript"],
          visibilities: ["private"],
        }),
      );
    });

    it("rejects a sort field outside the allowlist", async () => {
      await testApp
        .get(testApp.resolveOrpcPath(contract.macros.listMacros))
        .query({ page: 1, "sort[0][field]": "invalid", "sort[0][direction]": "asc" })
        .withAuth(testUserId)
        .expect(StatusCodes.BAD_REQUEST);
    });

    it("returns 500 when the paginated use case fails", async () => {
      vi.spyOn(listMacrosUseCase, "executePaginated").mockResolvedValue(
        failure(AppError.internal("Database error")),
      );

      await testApp
        .get(testApp.resolveOrpcPath(contract.macros.listMacros))
        .query({ page: 1 })
        .withAuth(testUserId)
        .expect(StatusCodes.INTERNAL_SERVER_ERROR);
    });
  });

  describe("listMacros", () => {
    it("should successfully list macros", async () => {
      // Arrange

      const macroIds = [faker.string.uuid(), faker.string.uuid()];
      const mockMacros: MacroDto[] = [
        {
          revision: "1",
          id: macroIds[0],
          name: "Test Macro 1",
          filename: generateHashedFilename(macroIds[0]),
          description: "Test Description 1",
          language: "python",
          code: "dGVzdCBjb2RlIDE=", // base64 encoded "test code 1"
          sortOrder: null,
          forkedFrom: null,
          organizationId: null,
          visibility: "public",
          createdBy: testUserId,
          createdAt: new Date(),
          updatedAt: new Date(),
          createdByName: "Test User",
        },
        {
          revision: "1",
          id: macroIds[1],
          name: "Test Macro 2",
          filename: generateHashedFilename(macroIds[1]),
          description: "Test Description 2",
          language: "javascript",
          code: "dGVzdCBjb2RlIDI=", // base64 encoded "test code 2"
          sortOrder: null,
          forkedFrom: null,
          organizationId: null,
          visibility: "public",
          createdBy: testUserId,
          createdAt: new Date(),
          updatedAt: new Date(),
          createdByName: "Test User",
        },
      ];

      vi.spyOn(listMacrosUseCase, "execute").mockResolvedValue(success(mockMacros));

      // Act
      const response = await testApp
        .get(testApp.resolveOrpcPath(contract.macros.listMacros))
        .withAuth(testUserId)
        .expect(StatusCodes.OK);

      // Assert
      expect(response.body).toHaveLength(2);
      expect((response.body as Record<string, unknown>[])[0]).toMatchObject({
        name: "Test Macro 1",
        language: "python",
      });
      expect((response.body as Record<string, unknown>[])[1]).toMatchObject({
        name: "Test Macro 2",
        language: "javascript",
      });
    });

    it("leaves each macro's code out of a summary list, and keeps it otherwise", async () => {
      const id = faker.string.uuid();
      const macro: MacroDto = {
        revision: "1",
        id,
        name: "Summary Macro",
        filename: generateHashedFilename(id),
        description: null,
        language: "python",
        code: "c3VtbWFyeSBjb2Rl",
        sortOrder: null,
        forkedFrom: null,
        organizationId: null,
        visibility: "public",
        createdBy: testUserId,
        createdAt: new Date(),
        updatedAt: new Date(),
        createdByName: "Test User",
      };
      vi.spyOn(listMacrosUseCase, "execute").mockResolvedValue(success([macro]));

      const summary = await testApp
        .get(testApp.resolveOrpcPath(contract.macros.listMacros))
        .query({ fields: "summary" })
        .withAuth(testUserId)
        .expect(StatusCodes.OK);
      const full = await testApp
        .get(testApp.resolveOrpcPath(contract.macros.listMacros))
        .withAuth(testUserId)
        .expect(StatusCodes.OK);

      expect(JSON.stringify(summary.body)).toContain("Summary Macro");
      expect(JSON.stringify(summary.body)).not.toContain("c3VtbWFyeSBjb2Rl");
      expect(JSON.stringify(full.body)).toContain("c3VtbWFyeSBjb2Rl");
    });

    it("should handle query parameters", async () => {
      // Arrange
      vi.spyOn(listMacrosUseCase, "execute").mockResolvedValue(success([]));

      // Act
      await testApp
        .get(testApp.resolveOrpcPath(contract.macros.listMacros))
        .query({ search: "test", language: "python" })
        .withAuth(testUserId)
        .expect(StatusCodes.OK);

      // Assert
      // eslint-disable-next-line @typescript-eslint/unbound-method
      expect(listMacrosUseCase.execute).toHaveBeenCalledWith({
        search: "test",
        languages: ["python"],
        scope: "all",
        userId: testUserId,
      });
    });

    it("filters the unpaged list by a single language and visibility", async () => {
      const r = await testApp.createMacro({
        name: "Filtered r",
        language: "r",
        createdBy: testUserId,
        visibility: "private",
      });
      const python = await testApp.createMacro({
        name: "Filtered python",
        language: "python",
        createdBy: testUserId,
        visibility: "private",
      });

      const response: SuperTestResponse<{ id: string }[]> = await testApp
        .get(testApp.resolveOrpcPath(contract.macros.listMacros))
        .query({ language: "r", visibility: "private" })
        .withAuth(testUserId)
        .expect(StatusCodes.OK);

      const ids = response.body.map((macro) => macro.id);
      expect(ids).toContain(r.id);
      expect(ids).not.toContain(python.id);
    });

    it("rejects an unknown language and an unknown visibility", async () => {
      const path = testApp.resolveOrpcPath(contract.macros.listMacros);

      await testApp
        .get(path)
        .query({ language: "java" })
        .withAuth(testUserId)
        .expect(StatusCodes.BAD_REQUEST);
      await testApp
        .get(path)
        .query({ visibility: "hidden" })
        .withAuth(testUserId)
        .expect(StatusCodes.BAD_REQUEST);
    });

    it("should handle use case failure", async () => {
      // Arrange
      vi.spyOn(listMacrosUseCase, "execute").mockResolvedValue(
        failure(AppError.internal("Database error")),
      );

      // Act & Assert
      await testApp
        .get(testApp.resolveOrpcPath(contract.macros.listMacros))
        .withAuth(testUserId)
        .expect(StatusCodes.INTERNAL_SERVER_ERROR);
    });

    it("should require authentication", async () => {
      // Act & Assert
      await testApp
        .get(testApp.resolveOrpcPath(contract.macros.listMacros))
        .expect(StatusCodes.UNAUTHORIZED);
    });
  });

  it("accepts only one concurrent macro save per revision", async () => {
    const userId = await testApp.createTestUser();
    const resource = await testApp.createMacro({ createdBy: userId, name: "Original" });
    expect(resource.revision).toBe("1");
    const path = testApp.resolveOrpcPath(contract.macros.updateMacro, { id: resource.id });
    const update = (name: string | undefined, expectedRevision?: string) =>
      testApp.put(path).withAuth(userId).send({ name, expectedRevision });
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
  describe("updateMacro", () => {
    it("should successfully update a macro", async () => {
      // Arrange
      const macroId = faker.string.uuid();
      const updateData: UpdateMacroDto = {
        name: "Updated Macro",
        description: "Updated Description",
        language: "javascript",
      };

      const mockUpdatedMacro: MacroDto = {
        revision: "1",
        id: macroId,
        name: "Updated Macro",
        filename: generateHashedFilename(macroId),
        description: "Updated Description",
        language: "javascript",
        code: "dXBkYXRlZCBjb2Rl", // base64 encoded "updated code"
        sortOrder: null,
        forkedFrom: null,
        organizationId: null,
        visibility: "public",
        createdBy: testUserId,
        createdAt: new Date(),
        updatedAt: new Date(),
        createdByName: "Test User",
      };

      vi.spyOn(updateMacroUseCase, "execute").mockResolvedValue(success(mockUpdatedMacro));

      // Act
      const response = await testApp
        .put(testApp.resolveOrpcPath(contract.macros.updateMacro, { id: macroId }))
        .withAuth(testUserId)
        .send(updateData)
        .expect(StatusCodes.OK);

      // Assert
      expect(response.body).toMatchObject({
        id: macroId,
        name: updateData.name,
        description: updateData.description,
        language: updateData.language,
        createdBy: testUserId,
        createdByName: "Test User",
      });
      // eslint-disable-next-line @typescript-eslint/unbound-method
      expect(updateMacroUseCase.execute).toHaveBeenCalledWith(macroId, updateData, testUserId);
    });

    it("should handle macro not found", async () => {
      // Arrange
      const macroId = faker.string.uuid();
      const updateData = {
        name: "Updated Macro",
      };

      vi.spyOn(updateMacroUseCase, "execute").mockResolvedValue(
        failure(AppError.notFound("Macro not found")),
      );

      // Act & Assert
      await testApp
        .put(testApp.resolveOrpcPath(contract.macros.updateMacro, { id: macroId }))
        .withAuth(testUserId)
        .send(updateData)
        .expect(StatusCodes.NOT_FOUND);
    });

    it("should handle update with code file", async () => {
      // Arrange
      const macroId = faker.string.uuid();
      const updateData = {
        name: "Updated Macro",
        code: "bmV3IGNvZGU=", // base64 encoded "new code"
      };

      const mockUpdatedMacro: MacroDto = {
        revision: "1",
        id: macroId,
        name: updateData.name,
        filename: generateHashedFilename(macroId),
        description: "Description",
        language: "python",
        code: "dXBkYXRlZCBjb2RlIHdpdGggZmlsZQ==", // base64 encoded "updated code with file"
        sortOrder: null,
        forkedFrom: null,
        organizationId: null,
        visibility: "public",
        createdBy: testUserId,
        createdAt: new Date(),
        updatedAt: new Date(),
        createdByName: "Test User",
      };

      vi.spyOn(updateMacroUseCase, "execute").mockResolvedValue(success(mockUpdatedMacro));

      // Act
      const response = await testApp
        .put(testApp.resolveOrpcPath(contract.macros.updateMacro, { id: macroId }))
        .withAuth(testUserId)
        .send(updateData)
        .expect(StatusCodes.OK);

      // Assert
      expect(response.body).toMatchObject({
        id: macroId,
        name: updateData.name,
        description: "Description",
        language: "python",
        createdBy: testUserId,
        createdByName: "Test User",
      });
      // eslint-disable-next-line @typescript-eslint/unbound-method
      expect(updateMacroUseCase.execute).toHaveBeenCalledWith(macroId, updateData, testUserId);
    });

    it("should require authentication", async () => {
      // Act & Assert
      await testApp
        .put(testApp.resolveOrpcPath(contract.macros.updateMacro, { id: faker.string.uuid() }))
        .send({ name: "Updated Name" })
        .expect(StatusCodes.UNAUTHORIZED);
    });
  });

  describe("executeMacro", () => {
    it("should successfully execute a macro", async () => {
      // Arrange
      const macroId = faker.string.uuid();
      vi.spyOn(executeMacroUseCase, "execute").mockResolvedValue(
        success({
          macro_id: macroId,
          success: true,
          output: { result: 42 },
        }),
      );

      // Act
      const response = await testApp
        .post(testApp.resolveOrpcPath(contract.macros.executeMacro, { id: macroId }))
        .withAuth(testUserId)
        .send({ data: { trace_1: [1, 2, 3] } })
        .expect(StatusCodes.OK);

      // Assert
      expect(response.body).toMatchObject({
        macro_id: macroId,
        success: true,
        output: { result: 42 },
      });
      // eslint-disable-next-line @typescript-eslint/unbound-method
      expect(executeMacroUseCase.execute).toHaveBeenCalledWith(macroId, {
        data: { trace_1: [1, 2, 3] },
      });
    });

    it("should handle execution failure result", async () => {
      // Arrange
      const macroId = faker.string.uuid();
      vi.spyOn(executeMacroUseCase, "execute").mockResolvedValue(
        success({
          macro_id: macroId,
          success: false,
          error: "Script compilation failed",
        }),
      );

      // Act
      const response = await testApp
        .post(testApp.resolveOrpcPath(contract.macros.executeMacro, { id: macroId }))
        .withAuth(testUserId)
        .send({ data: { x: 1 } })
        .expect(StatusCodes.OK);

      // Assert
      expect(response.body).toMatchObject({
        macro_id: macroId,
        success: false,
        error: "Script compilation failed",
      });
    });

    it("should handle macro not found", async () => {
      // Arrange
      const macroId = faker.string.uuid();
      vi.spyOn(executeMacroUseCase, "execute").mockResolvedValue(
        failure(AppError.notFound("Macro not found")),
      );

      // Act & Assert
      await testApp
        .post(testApp.resolveOrpcPath(contract.macros.executeMacro, { id: macroId }))
        .withAuth(testUserId)
        .send({ data: { x: 1 } })
        .expect(StatusCodes.NOT_FOUND);
    });

    it("should handle use case internal error", async () => {
      // Arrange
      const macroId = faker.string.uuid();
      vi.spyOn(executeMacroUseCase, "execute").mockResolvedValue(
        failure(AppError.internal("Failed to fetch macro script")),
      );

      // Act & Assert
      await testApp
        .post(testApp.resolveOrpcPath(contract.macros.executeMacro, { id: macroId }))
        .withAuth(testUserId)
        .send({ data: {} })
        .expect(StatusCodes.INTERNAL_SERVER_ERROR);
    });

    it("should require authentication", async () => {
      // Act & Assert
      await testApp
        .post(testApp.resolveOrpcPath(contract.macros.executeMacro, { id: faker.string.uuid() }))
        .send({ data: {} })
        .expect(StatusCodes.UNAUTHORIZED);
    });
  });

  describe("deleteMacro", () => {
    beforeEach(() => {
      analyticsAdapter.setFlag(FEATURE_FLAGS.MACRO_DELETION, true);
    });

    it("should successfully delete a macro", async () => {
      // Arrange
      const macroId = faker.string.uuid();
      vi.spyOn(deleteMacroUseCase, "execute").mockResolvedValue(success(undefined));

      // Act
      await testApp
        .delete(testApp.resolveOrpcPath(contract.macros.deleteMacro, { id: macroId }))
        .withAuth(testUserId)
        .expect(StatusCodes.NO_CONTENT);

      // Assert
      // eslint-disable-next-line @typescript-eslint/unbound-method
      expect(deleteMacroUseCase.execute).toHaveBeenCalledWith(macroId, testUserId);
    });

    it("should return 403 if macro deletion is disabled", async () => {
      // Override mock to disable feature flag
      analyticsAdapter.setFlag(FEATURE_FLAGS.MACRO_DELETION, false);

      const macroId = faker.string.uuid();

      await testApp
        .delete(testApp.resolveOrpcPath(contract.macros.deleteMacro, { id: macroId }))
        .withAuth(testUserId)
        .expect(StatusCodes.FORBIDDEN);
    });

    it("should handle macro not found", async () => {
      // Arrange
      const macroId = faker.string.uuid();
      vi.spyOn(deleteMacroUseCase, "execute").mockResolvedValue(
        failure(AppError.notFound("Macro not found")),
      );

      // Act & Assert
      await testApp
        .delete(testApp.resolveOrpcPath(contract.macros.deleteMacro, { id: macroId }))
        .withAuth(testUserId)
        .expect(StatusCodes.NOT_FOUND);
    });

    it("should handle database errors", async () => {
      // Arrange
      const macroId = faker.string.uuid();
      vi.spyOn(deleteMacroUseCase, "execute").mockResolvedValue(
        failure(AppError.internal("Database error")),
      );

      // Act & Assert
      await testApp
        .delete(testApp.resolveOrpcPath(contract.macros.deleteMacro, { id: macroId }))
        .withAuth(testUserId)
        .expect(StatusCodes.INTERNAL_SERVER_ERROR);
    });

    it("should require authentication", async () => {
      // Act & Assert
      await testApp
        .delete(testApp.resolveOrpcPath(contract.macros.deleteMacro, { id: faker.string.uuid() }))
        .expect(StatusCodes.UNAUTHORIZED);
    });
  });

  describe("setVisibility", () => {
    // Unlike the mocked use-cases above, these drive the real SetVisibilityUseCase
    // against real rows — the monotonic rule is the point of the endpoint.
    it("publishes a private macro and returns its new visibility", async () => {
      const macro = await testApp.createMacro({
        name: "Private macro",
        createdBy: testUserId,
        visibility: "private",
      });

      const res = await testApp
        .patch(testApp.resolveOrpcPath(contract.macros.setVisibility, { id: macro.id }))
        .withAuth(testUserId)
        .send({ visibility: "public" })
        .expect(StatusCodes.OK);

      expect(res.body).toEqual({ id: macro.id, visibility: "public" });
    });

    it("refuses to take a public macro back to private", async () => {
      const macro = await testApp.createMacro({
        name: "Public macro",
        createdBy: testUserId,
        visibility: "public",
      });

      await testApp
        .patch(testApp.resolveOrpcPath(contract.macros.setVisibility, { id: macro.id }))
        .withAuth(testUserId)
        .send({ visibility: "private" })
        .expect(StatusCodes.BAD_REQUEST);
    });
  });

  describe("authentication and authorization", () => {
    it("should reject requests without authentication for all endpoints", async () => {
      const macroId = faker.string.uuid();

      // Test all endpoints without auth
      await testApp
        .post(testApp.resolveOrpcPath(contract.macros.createMacro))
        .send({})
        .expect(StatusCodes.UNAUTHORIZED);

      await testApp
        .get(testApp.resolveOrpcPath(contract.macros.getMacro, { id: macroId }))
        .expect(StatusCodes.UNAUTHORIZED);

      await testApp
        .get(testApp.resolveOrpcPath(contract.macros.listMacros))
        .expect(StatusCodes.UNAUTHORIZED);

      await testApp
        .put(testApp.resolveOrpcPath(contract.macros.updateMacro, { id: macroId }))
        .send({})
        .expect(StatusCodes.UNAUTHORIZED);

      await testApp
        .delete(testApp.resolveOrpcPath(contract.macros.deleteMacro, { id: macroId }))
        .expect(StatusCodes.UNAUTHORIZED);

      await testApp
        .post(testApp.resolveOrpcPath(contract.macros.executeMacro, { id: macroId }))
        .send({ data: {} })
        .expect(StatusCodes.UNAUTHORIZED);
    });
  });

  describe("authorization", () => {
    // Each guarded route must delegate to AuthorizationService.can() with the
    // resource/action declared by its @CanAccess decorator, and turn a denial
    // into a 403. Mocking can() to deny pins the {resource, action} wiring, so a
    // missing or wrong-action decorator fails here.
    it.each([
      {
        name: "get macro",
        action: "read",
        request: (id: string, userId: string) =>
          testApp.get(testApp.resolveOrpcPath(contract.macros.getMacro, { id })).withAuth(userId),
      },
      {
        name: "update macro",
        action: "update",
        request: (id: string, userId: string) =>
          testApp
            .put(testApp.resolveOrpcPath(contract.macros.updateMacro, { id }))
            .withAuth(userId)
            .send({ name: "Blocked update" }),
      },
      {
        name: "execute macro",
        action: "read",
        request: (id: string, userId: string) =>
          testApp
            .post(testApp.resolveOrpcPath(contract.macros.executeMacro, { id }))
            .withAuth(userId)
            .send({ data: {} }),
      },
      {
        name: "delete macro",
        action: "manage",
        request: (id: string, userId: string) =>
          testApp
            .delete(testApp.resolveOrpcPath(contract.macros.deleteMacro, { id }))
            .withAuth(userId),
      },
      {
        name: "set macro visibility",
        action: "manage",
        request: (id: string, userId: string) =>
          testApp
            .patch(testApp.resolveOrpcPath(contract.macros.setVisibility, { id }))
            .withAuth(userId)
            .send({ visibility: "public" }),
      },
      {
        name: "list compatible protocols",
        action: "read",
        request: (id: string, userId: string) =>
          testApp
            .get(testApp.resolveOrpcPath(contract.macros.listCompatibleProtocols, { id }))
            .withAuth(userId),
      },
      {
        name: "add compatible protocols",
        action: "update",
        request: (id: string, userId: string) =>
          testApp
            .post(testApp.resolveOrpcPath(contract.macros.addCompatibleProtocols, { id }))
            .withAuth(userId)
            .send({ protocolIds: [faker.string.uuid()] }),
      },
      {
        name: "remove compatible protocol",
        action: "update",
        request: (id: string, userId: string) =>
          testApp
            .delete(
              testApp.resolveOrpcPath(contract.macros.removeCompatibleProtocol, {
                id,
                protocolId: faker.string.uuid(),
              }),
            )
            .withAuth(userId),
      },
    ])("requires $action access to $name", async ({ action, request }) => {
      const canSpy = vi
        .spyOn(testApp.module.get(AuthorizationService), "can")
        .mockResolvedValue({ allow: false, reason: "forbidden", organizationId: null });
      const macroId = faker.string.uuid();

      await request(macroId, testUserId).expect(StatusCodes.FORBIDDEN);

      expect(canSpy).toHaveBeenCalledWith(testUserId, {
        resourceType: "macro",
        resourceId: macroId,
        action,
      });
    });

    it("returns 403 when creating a macro in an organization the caller is not a member of", async () => {
      const organizationId = faker.string.uuid();
      const isOrgMemberSpy = vi
        .spyOn(testApp.module.get(AuthorizationService), "isOrgMember")
        .mockResolvedValue(false);

      await testApp
        .post(testApp.resolveOrpcPath(contract.macros.createMacro))
        .withAuth(testUserId)
        .send({ name: "Org macro", language: "python", code: btoa("print('x')"), organizationId })
        .expect(StatusCodes.FORBIDDEN);

      expect(isOrgMemberSpy).toHaveBeenCalledWith(testUserId, organizationId);
    });
  });
});

describe("MacroController – macro-protocol endpoints", () => {
  const testApp = TestHarness.App;
  let testUserId: string;
  let macroProtocolRepository: MacroProtocolRepository;

  beforeAll(async () => {
    await testApp.setup({ mock: { AnalyticsAdapter: true } });
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    testUserId = await testApp.createTestUser({});
    macroProtocolRepository = testApp.module.get(MacroProtocolRepository);
  });

  afterEach(() => {
    testApp.afterEach();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  // Helper to create a protocol for tests
  async function createTestProtocol(userId: string) {
    const [protocol] = await testApp.database
      .insert(protocols)
      .values({
        name: `ctrl-protocol-${faker.string.alphanumeric(8)}`,
        description: "controller test protocol",
        code: [{}],
        family: "multispeq",
        createdBy: userId,
      })
      .returning();
    return protocol;
  }

  describe("listCompatibleProtocols", () => {
    it("should return 200 with linked protocols", async () => {
      const macro = await testApp.createMacro({
        name: "List Protocols Macro",
        createdBy: testUserId,
      });

      const protocol1 = await createTestProtocol(testUserId);
      const protocol2 = await createTestProtocol(testUserId);
      await macroProtocolRepository.addProtocols(macro.id, [protocol1.id, protocol2.id]);

      const path = testApp.resolveOrpcPath(contract.macros.listCompatibleProtocols, {
        id: macro.id,
      });

      const response: SuperTestResponse<MacroProtocolList> = await testApp
        .get(path)
        .withAuth(testUserId)
        .expect(StatusCodes.OK);
      expect(response.body).toHaveLength(2);

      const protocolIds = response.body.map((e) => e.protocol.id);
      expect(protocolIds).toContain(protocol1.id);
      expect(protocolIds).toContain(protocol2.id);
    });

    it("should return 200 with empty array when no protocols linked", async () => {
      const macro = await testApp.createMacro({
        name: "Empty Protocols Macro",
        createdBy: testUserId,
      });

      const path = testApp.resolveOrpcPath(contract.macros.listCompatibleProtocols, {
        id: macro.id,
      });

      const response = await testApp.get(path).withAuth(testUserId).expect(StatusCodes.OK);
      expect(response.body).toHaveLength(0);
    });

    it("should return 401 without auth", async () => {
      const macro = await testApp.createMacro({
        name: "Unauth List Macro",
        createdBy: testUserId,
      });

      const path = testApp.resolveOrpcPath(contract.macros.listCompatibleProtocols, {
        id: macro.id,
      });

      await testApp.get(path).withoutAuth().expect(StatusCodes.UNAUTHORIZED);
    });

    it("should return 404 for unknown macro", async () => {
      const nonExistentId = faker.string.uuid();
      const path = testApp.resolveOrpcPath(contract.macros.listCompatibleProtocols, {
        id: nonExistentId,
      });

      await testApp.get(path).withAuth(testUserId).expect(StatusCodes.NOT_FOUND);
    });
  });

  describe("addCompatibleProtocols", () => {
    it("should return 201 with valid body", async () => {
      const macro = await testApp.createMacro({
        name: "Add Protocols Controller Macro",
        createdBy: testUserId,
      });

      const protocol = await createTestProtocol(testUserId);

      const path = testApp.resolveOrpcPath(contract.macros.addCompatibleProtocols, {
        id: macro.id,
      });

      const response: SuperTestResponse<MacroProtocolList> = await testApp
        .post(path)
        .withAuth(testUserId)
        .send({ protocolIds: [protocol.id] })
        .expect(StatusCodes.CREATED);

      expect(response.body).toHaveLength(1);
      expect(response.body[0].protocol.id).toBe(protocol.id);
    });

    it("should return 401 without auth", async () => {
      const macro = await testApp.createMacro({
        name: "Unauth Add Macro",
        createdBy: testUserId,
      });

      const protocol = await createTestProtocol(testUserId);

      const path = testApp.resolveOrpcPath(contract.macros.addCompatibleProtocols, {
        id: macro.id,
      });

      await testApp
        .post(path)
        .withoutAuth()
        .send({ protocolIds: [protocol.id] })
        .expect(StatusCodes.UNAUTHORIZED);
    });

    it("should return 403 for non-creator", async () => {
      const macro = await testApp.createMacro({
        name: "Forbidden Add Macro",
        createdBy: testUserId,
      });

      const otherUserId = await testApp.createTestUser({ email: "other-ctrl@example.com" });
      const protocol = await createTestProtocol(testUserId);

      const path = testApp.resolveOrpcPath(contract.macros.addCompatibleProtocols, {
        id: macro.id,
      });

      await testApp
        .post(path)
        .withAuth(otherUserId)
        .send({ protocolIds: [protocol.id] })
        .expect(StatusCodes.FORBIDDEN);
    });

    it("should return 404 for unknown macro", async () => {
      const nonExistentId = faker.string.uuid();
      const protocol = await createTestProtocol(testUserId);

      const path = testApp.resolveOrpcPath(contract.macros.addCompatibleProtocols, {
        id: nonExistentId,
      });

      await testApp
        .post(path)
        .withAuth(testUserId)
        .send({ protocolIds: [protocol.id] })
        .expect(StatusCodes.NOT_FOUND);
    });
  });

  describe("removeCompatibleProtocol", () => {
    it("should return 204 on successful removal", async () => {
      const macro = await testApp.createMacro({
        name: "Remove Protocol Controller Macro",
        createdBy: testUserId,
      });

      const protocol = await createTestProtocol(testUserId);
      await macroProtocolRepository.addProtocols(macro.id, [protocol.id]);

      const path = testApp.resolveOrpcPath(contract.macros.removeCompatibleProtocol, {
        id: macro.id,
        protocolId: protocol.id,
      });

      await testApp.delete(path).withAuth(testUserId).expect(StatusCodes.NO_CONTENT);

      // Verify it was actually removed
      const listPath = testApp.resolveOrpcPath(contract.macros.listCompatibleProtocols, {
        id: macro.id,
      });
      const listResponse = await testApp.get(listPath).withAuth(testUserId).expect(StatusCodes.OK);
      expect(listResponse.body).toHaveLength(0);
    });

    it("should return 401 without auth", async () => {
      const macro = await testApp.createMacro({
        name: "Unauth Remove Macro",
        createdBy: testUserId,
      });

      const protocol = await createTestProtocol(testUserId);
      await macroProtocolRepository.addProtocols(macro.id, [protocol.id]);

      const path = testApp.resolveOrpcPath(contract.macros.removeCompatibleProtocol, {
        id: macro.id,
        protocolId: protocol.id,
      });

      await testApp.delete(path).withoutAuth().expect(StatusCodes.UNAUTHORIZED);
    });

    it("should return 403 for non-creator", async () => {
      const macro = await testApp.createMacro({
        name: "Forbidden Remove Controller Macro",
        createdBy: testUserId,
      });

      const otherUserId = await testApp.createTestUser({ email: "other-remove-ctrl@example.com" });
      const protocol = await createTestProtocol(testUserId);
      await macroProtocolRepository.addProtocols(macro.id, [protocol.id]);

      const path = testApp.resolveOrpcPath(contract.macros.removeCompatibleProtocol, {
        id: macro.id,
        protocolId: protocol.id,
      });

      await testApp.delete(path).withAuth(otherUserId).expect(StatusCodes.FORBIDDEN);
    });

    it("should return 404 for unknown macro", async () => {
      const nonExistentId = faker.string.uuid();
      const fakeProtocolId = faker.string.uuid();

      const path = testApp.resolveOrpcPath(contract.macros.removeCompatibleProtocol, {
        id: nonExistentId,
        protocolId: fakeProtocolId,
      });

      await testApp.delete(path).withAuth(testUserId).expect(StatusCodes.NOT_FOUND);
    });
  });
});
