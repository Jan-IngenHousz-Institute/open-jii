import { faker } from "@faker-js/faker";
import { StatusCodes } from "http-status-codes";
import { z } from "zod";

import { contract } from "@repo/api/contract";
import type { ProtocolMacroList } from "@repo/api/domains/protocol/protocol.schema";
import { zRowRevision } from "@repo/api/shared/revision";
import { eq, protocols, macros, protocolMacros } from "@repo/database";

import { AuthorizationService } from "../../authorization/authorization.service";
import { AppError, failure, success } from "../../common/utils/fp-utils";
import { TestHarness } from "../../test/test-harness";
import type { SuperTestResponse } from "../../test/test-harness";
import { CreateProtocolUseCase } from "../application/use-cases/create-protocol/create-protocol";
import { ListProtocolsUseCase } from "../application/use-cases/list-protocols/list-protocols";
import { ANALYTICS_PORT } from "../core/ports/analytics.port";
import type { AnalyticsPort } from "../core/ports/analytics.port";
import { ProtocolMacroRepository } from "../core/repositories/protocol-macro.repository";

describe("ProtocolController - createProtocol", () => {
  const testApp = TestHarness.App;
  let testUserId: string;
  let createProtocolUseCase: CreateProtocolUseCase;

  beforeAll(async () => {
    await testApp.setup({ mock: { AnalyticsAdapter: true } });
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    testUserId = await testApp.createTestUser({});
    createProtocolUseCase = testApp.module.get(CreateProtocolUseCase);
  });

  afterEach(() => {
    testApp.afterEach();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  it("returns strict protocol issues with their JSON paths in the HTTP 400 response", async () => {
    const analytics = testApp.module.get<AnalyticsPort>(ANALYTICS_PORT);
    vi.spyOn(analytics, "isFeatureFlagEnabled").mockResolvedValueOnce(false);
    const response = await testApp
      .post(testApp.resolveOrpcPath(contract.protocols.createProtocol))
      .withAuth(testUserId)
      .send({ name: "Invalid averages", code: [{ averages: 0 }], family: "multispeq" })
      .expect(StatusCodes.BAD_REQUEST);

    expect(response.body).toMatchObject({
      code: "BAD_REQUEST",
      data: { issues: [{ rule: "multispeq.schema", path: "/0/averages" }] },
    });
  });

  it("should return 409 when a protocol with the same name already exists", async () => {
    // Arrange
    const protocolData = {
      name: "Test Protocol",
      description: "A test protocol description",
      code: [{ steps: [{ name: "Step 1", action: "test" }] }],
      family: "multispeq",
    };

    vi.spyOn(createProtocolUseCase, "execute").mockResolvedValue(
      failure(AppError.conflict("A protocol with this name already exists")),
    );

    // Act
    const response = await testApp
      .post(testApp.resolveOrpcPath(contract.protocols.createProtocol))
      .withAuth(testUserId)
      .send(protocolData)
      .expect(StatusCodes.CONFLICT);

    // Assert
    expect(response.body).toMatchObject({
      message: "A protocol with this name already exists",
    });
  });

  it("returns 403 when creating a protocol in an organization the caller is not a member of", async () => {
    const organizationId = faker.string.uuid();
    const isOrgMemberSpy = vi
      .spyOn(testApp.module.get(AuthorizationService), "isOrgMember")
      .mockResolvedValue(false);

    await testApp
      .post(testApp.resolveOrpcPath(contract.protocols.createProtocol))
      .withAuth(testUserId)
      .send({
        name: "Org protocol",
        description: "x",
        code: [{ steps: [] }],
        family: "multispeq",
        organizationId,
      })
      .expect(StatusCodes.FORBIDDEN);

    expect(isOrgMemberSpy).toHaveBeenCalledWith(testUserId, organizationId);
  });
});

describe("ProtocolController - read and update endpoints", () => {
  const testApp = TestHarness.App;
  let testUserId: string;

  beforeAll(async () => {
    await testApp.setup({ mock: { AnalyticsAdapter: true } });
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    testUserId = await testApp.createTestUser({});
  });

  afterEach(() => {
    testApp.afterEach();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  it("getProtocol returns 200 with the protocol and parsed code", async () => {
    const protocol = await testApp.createProtocol({
      name: "Readable Protocol",
      createdBy: testUserId,
    });

    const path = testApp.resolveOrpcPath(contract.protocols.getProtocol, { id: protocol.id });
    const response: SuperTestResponse<{ id: string; name: string; code: unknown[] }> = await testApp
      .get(path)
      .withAuth(testUserId)
      .expect(StatusCodes.OK);

    expect(response.body).toMatchObject({ id: protocol.id, name: "Readable Protocol" });
    expect(Array.isArray(response.body.code)).toBe(true);
  });

  it("getProtocol returns 404 for an unknown id", async () => {
    const path = testApp.resolveOrpcPath(contract.protocols.getProtocol, {
      id: faker.string.uuid(),
    });

    await testApp.get(path).withAuth(testUserId).expect(StatusCodes.NOT_FOUND);
  });

  it("keeps the default array order without counts and includes counts only for pages", async () => {
    const alpha = await testApp.createProtocol({ name: "Alpha", createdBy: testUserId });
    const zulu = await testApp.createProtocol({ name: "Zulu", createdBy: testUserId });
    await testApp.database.update(protocols).set({ sortOrder: 1 }).where(eq(protocols.id, zulu.id));
    const compatible = await testApp.createMacro({ name: "Compatible", createdBy: testUserId });
    await testApp.database.insert(protocolMacros).values({
      protocolId: zulu.id,
      macroId: compatible.id,
    });
    const path = testApp.resolveOrpcPath(contract.protocols.listProtocols);

    const array: SuperTestResponse<{ id: string }[]> = await testApp
      .get(path)
      .withAuth(testUserId)
      .expect(StatusCodes.OK);

    expect(array.body.map((item) => item.id)).toEqual([zulu.id, alpha.id]);
    for (const item of array.body) {
      expect(item).not.toHaveProperty("compatibleMacroCount");
    }

    const page: SuperTestResponse<{ items: { id: string; compatibleMacroCount: number }[] }> =
      await testApp.get(path).query({ page: 1 }).withAuth(testUserId).expect(StatusCodes.OK);

    expect(page.body.items.map((item) => [item.id, item.compatibleMacroCount])).toEqual([
      [zulu.id, 1],
      [alpha.id, 0],
    ]);
  });

  it("listProtocols returns 200 including the created protocol", async () => {
    const protocol = await testApp.createProtocol({
      name: "Listed Protocol",
      createdBy: testUserId,
    });

    const path = testApp.resolveOrpcPath(contract.protocols.listProtocols);
    const response: SuperTestResponse<{ id: string }[]> = await testApp
      .get(path)
      .withAuth(testUserId)
      .expect(StatusCodes.OK);

    expect(response.body.some((p) => p.id === protocol.id)).toBe(true);
  });

  it("listProtocols returns the page envelope when a page is requested", async () => {
    const protocol = await testApp.createProtocol({
      name: "Paged Protocol",
      createdBy: testUserId,
    });

    const path = testApp.resolveOrpcPath(contract.protocols.listProtocols);
    const response: SuperTestResponse<{ items: { id: string }[]; totalCount: number }> =
      await testApp
        .get(path)
        .query({ page: 1, pageSize: 10 })
        .withAuth(testUserId)
        .expect(StatusCodes.OK);

    expect(response.body.items.some((p) => p.id === protocol.id)).toBe(true);
    expect(response.body.totalCount).toBeGreaterThan(0);
  });

  it("listProtocols applies an explicit sort from the query string", async () => {
    await testApp.createProtocol({ name: "Alpha sorted", createdBy: testUserId });
    await testApp.createProtocol({ name: "Zulu sorted", createdBy: testUserId });

    const response: SuperTestResponse<{ items: { name: string }[] }> = await testApp
      .get(testApp.resolveOrpcPath(contract.protocols.listProtocols))
      .query({ page: 1, "sort[0][field]": "name", "sort[0][direction]": "desc" })
      .withAuth(testUserId)
      .expect(StatusCodes.OK);

    expect(response.body.items.map((protocol) => protocol.name)).toEqual([
      "Zulu sorted",
      "Alpha sorted",
    ]);
  });

  it("listProtocols rejects a sort field outside the allowlist", async () => {
    await testApp
      .get(testApp.resolveOrpcPath(contract.protocols.listProtocols))
      .query({ page: 1, "sort[0][field]": "invalid", "sort[0][direction]": "asc" })
      .withAuth(testUserId)
      .expect(StatusCodes.BAD_REQUEST);
  });

  it("listProtocols passes the indexed family and visibility arrays the web client sends", async () => {
    const executeSpy = vi
      .spyOn(testApp.module.get(ListProtocolsUseCase), "executePaginated")
      .mockResolvedValue(success({ items: [], totalCount: 0, activityAvailable: false }));

    await testApp
      .get(testApp.resolveOrpcPath(contract.protocols.listProtocols))
      .query("family[0]=ambyte&family[1]=multispeq&visibility[0]=private&page=1")
      .withAuth(testUserId)
      .expect(StatusCodes.OK);

    expect(executeSpy).toHaveBeenCalledWith(1, expect.any(Number), {
      userId: testUserId,
      scope: "all",
      families: ["ambyte", "multispeq"],
      visibilities: ["private"],
    });
  });

  it("listProtocols filters the unpaged list by a single family and visibility", async () => {
    const ambyte = await testApp.createProtocol({
      name: "Filtered ambyte",
      family: "ambyte",
      createdBy: testUserId,
      visibility: "private",
    });
    const multispeq = await testApp.createProtocol({
      name: "Filtered multispeq",
      family: "multispeq",
      createdBy: testUserId,
      visibility: "private",
    });

    const response: SuperTestResponse<{ id: string }[]> = await testApp
      .get(testApp.resolveOrpcPath(contract.protocols.listProtocols))
      .query({ family: "ambyte", visibility: "private" })
      .withAuth(testUserId)
      .expect(StatusCodes.OK);

    const ids = response.body.map((protocol) => protocol.id);
    expect(ids).toContain(ambyte.id);
    expect(ids).not.toContain(multispeq.id);
  });

  it("listProtocols rejects the mobile family and an unknown visibility", async () => {
    const path = testApp.resolveOrpcPath(contract.protocols.listProtocols);

    await testApp
      .get(path)
      .query({ family: "mobile" })
      .withAuth(testUserId)
      .expect(StatusCodes.BAD_REQUEST);
    await testApp
      .get(path)
      .query({ visibility: "hidden" })
      .withAuth(testUserId)
      .expect(StatusCodes.BAD_REQUEST);
  });

  it("listProtocols paginated returns 500 when the paginated use case fails", async () => {
    vi.spyOn(testApp.module.get(ListProtocolsUseCase), "executePaginated").mockResolvedValue(
      failure(AppError.internal("Database error")),
    );

    await testApp
      .get(testApp.resolveOrpcPath(contract.protocols.listProtocols))
      .query({ page: 1 })
      .withAuth(testUserId)
      .expect(StatusCodes.INTERNAL_SERVER_ERROR);
  });

  it("updateProtocol returns 403 when a non-creator tries to update", async () => {
    const protocol = await testApp.createProtocol({
      name: "Owned Protocol",
      createdBy: testUserId,
    });
    const otherUserId = await testApp.createTestUser({});

    const path = testApp.resolveOrpcPath(contract.protocols.updateProtocol, { id: protocol.id });
    await testApp
      .patch(path)
      .withAuth(otherUserId)
      .send({ name: "Hijacked" })
      .expect(StatusCodes.FORBIDDEN);
  });

  it("accepts only one concurrent protocol save per revision", async () => {
    const userId = await testApp.createTestUser();
    const resource = await testApp.createProtocol({ createdBy: userId, name: "Original" });
    expect(resource.revision).toBe("1");
    const path = testApp.resolveOrpcPath(contract.protocols.updateProtocol, { id: resource.id });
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
  describe("setVisibility", () => {
    const visibilityPath = (id: string) =>
      testApp.resolveOrpcPath(contract.protocols.setVisibility, { id });

    it("publishes a private protocol and returns its new visibility", async () => {
      const protocol = await testApp.createProtocol({
        name: "Private Protocol",
        createdBy: testUserId,
        visibility: "private",
      });

      const response = await testApp
        .patch(visibilityPath(protocol.id))
        .withAuth(testUserId)
        .send({ visibility: "public" })
        .expect(StatusCodes.OK);

      expect(response.body).toEqual({ id: protocol.id, visibility: "public" });
    });

    it("refuses to take a public protocol back to private", async () => {
      const protocol = await testApp.createProtocol({
        name: "Public Protocol",
        createdBy: testUserId,
        visibility: "public",
      });

      await testApp
        .patch(visibilityPath(protocol.id))
        .withAuth(testUserId)
        .send({ visibility: "private" })
        .expect(StatusCodes.BAD_REQUEST);
    });
  });

  describe("authorization", () => {
    // Each guarded route must delegate to AuthorizationService.can() with the
    // resource/action declared by its @CanAccess decorator, and turn a denial
    // into a 403. Mocking can() to deny pins the {resource, action} wiring, so a
    // missing or wrong-action decorator fails here.
    it.each([
      {
        name: "get protocol",
        action: "read",
        request: (id: string, userId: string) =>
          testApp
            .get(testApp.resolveOrpcPath(contract.protocols.getProtocol, { id }))
            .withAuth(userId),
      },
      {
        name: "update protocol",
        action: "update",
        request: (id: string, userId: string) =>
          testApp
            .patch(testApp.resolveOrpcPath(contract.protocols.updateProtocol, { id }))
            .withAuth(userId)
            .send({ name: "Blocked update" }),
      },
      {
        name: "delete protocol",
        action: "manage",
        request: (id: string, userId: string) =>
          testApp
            .delete(testApp.resolveOrpcPath(contract.protocols.deleteProtocol, { id }))
            .withAuth(userId),
      },
      {
        name: "set protocol visibility",
        action: "manage",
        request: (id: string, userId: string) =>
          testApp
            .patch(testApp.resolveOrpcPath(contract.protocols.setVisibility, { id }))
            .withAuth(userId)
            .send({ visibility: "public" }),
      },
      {
        name: "list compatible macros",
        action: "read",
        request: (id: string, userId: string) =>
          testApp
            .get(testApp.resolveOrpcPath(contract.protocols.listCompatibleMacros, { id }))
            .withAuth(userId),
      },
      {
        name: "add compatible macros",
        action: "update",
        request: (id: string, userId: string) =>
          testApp
            .post(testApp.resolveOrpcPath(contract.protocols.addCompatibleMacros, { id }))
            .withAuth(userId)
            .send({ macroIds: [faker.string.uuid()] }),
      },
      {
        name: "remove compatible macro",
        action: "update",
        request: (id: string, userId: string) =>
          testApp
            .delete(
              testApp.resolveOrpcPath(contract.protocols.removeCompatibleMacro, {
                id,
                macroId: faker.string.uuid(),
              }),
            )
            .withAuth(userId),
      },
    ])("requires $action access to $name", async ({ action, request }) => {
      const canSpy = vi
        .spyOn(testApp.module.get(AuthorizationService), "can")
        .mockResolvedValue({ allow: false, reason: "forbidden", organizationId: null });
      const protocolId = faker.string.uuid();

      await request(protocolId, testUserId).expect(StatusCodes.FORBIDDEN);

      expect(canSpy).toHaveBeenCalledWith(testUserId, {
        resourceType: "protocol",
        resourceId: protocolId,
        action,
      });
    });
  });
});

describe("ProtocolController - protocol-macro endpoints", () => {
  const testApp = TestHarness.App;
  let testUserId: string;
  let protocolMacroRepository: ProtocolMacroRepository;

  beforeAll(async () => {
    await testApp.setup({ mock: { AnalyticsAdapter: true } });
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    testUserId = await testApp.createTestUser({});
    protocolMacroRepository = testApp.module.get(ProtocolMacroRepository);
  });

  afterEach(() => {
    testApp.afterEach();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  // Helper to create a macro for tests
  async function createTestMacro(userId: string) {
    const [macro] = await testApp.database
      .insert(macros)
      .values({
        name: `ctrl-macro-${faker.string.alphanumeric(8)}`,
        filename: `macro_${faker.string.alphanumeric(8)}`,
        description: "controller test macro",
        language: "python",
        code: btoa("print('hello')"),
        createdBy: userId,
      })
      .returning();
    return macro;
  }

  describe("listCompatibleMacros", () => {
    it("should return 200 with linked macros", async () => {
      const protocol = await testApp.createProtocol({
        name: "List Macros Protocol",
        createdBy: testUserId,
      });

      const macro1 = await createTestMacro(testUserId);
      const macro2 = await createTestMacro(testUserId);
      await protocolMacroRepository.addMacros(protocol.id, [macro1.id, macro2.id]);

      const path = testApp.resolveOrpcPath(contract.protocols.listCompatibleMacros, {
        id: protocol.id,
      });

      const response: SuperTestResponse<ProtocolMacroList> = await testApp
        .get(path)
        .withAuth(testUserId)
        .expect(StatusCodes.OK);
      expect(response.body).toHaveLength(2);

      const macroIds = response.body.map((e) => e.macro.id);
      expect(macroIds).toContain(macro1.id);
      expect(macroIds).toContain(macro2.id);
    });

    it("should return 200 with empty array when no macros linked", async () => {
      const protocol = await testApp.createProtocol({
        name: "Empty Macros Protocol",
        createdBy: testUserId,
      });

      const path = testApp.resolveOrpcPath(contract.protocols.listCompatibleMacros, {
        id: protocol.id,
      });

      const response = await testApp.get(path).withAuth(testUserId).expect(StatusCodes.OK);
      expect(response.body).toHaveLength(0);
    });

    it("should return 401 without auth", async () => {
      const protocol = await testApp.createProtocol({
        name: "Unauth List Protocol",
        createdBy: testUserId,
      });

      const path = testApp.resolveOrpcPath(contract.protocols.listCompatibleMacros, {
        id: protocol.id,
      });

      await testApp.get(path).withoutAuth().expect(StatusCodes.UNAUTHORIZED);
    });

    it("should return 404 for unknown protocol", async () => {
      const nonExistentId = faker.string.uuid();
      const path = testApp.resolveOrpcPath(contract.protocols.listCompatibleMacros, {
        id: nonExistentId,
      });

      await testApp.get(path).withAuth(testUserId).expect(StatusCodes.NOT_FOUND);
    });
  });

  describe("addCompatibleMacros", () => {
    it("should return 201 with valid body", async () => {
      const protocol = await testApp.createProtocol({
        name: "Add Macros Controller Protocol",
        createdBy: testUserId,
      });

      const macro = await createTestMacro(testUserId);

      const path = testApp.resolveOrpcPath(contract.protocols.addCompatibleMacros, {
        id: protocol.id,
      });

      const response: SuperTestResponse<ProtocolMacroList> = await testApp
        .post(path)
        .withAuth(testUserId)
        .send({ macroIds: [macro.id] })
        .expect(StatusCodes.CREATED);

      expect(response.body).toHaveLength(1);
      expect(response.body[0].macro.id).toBe(macro.id);
    });

    it("should return 401 without auth", async () => {
      const protocol = await testApp.createProtocol({
        name: "Unauth Add Protocol",
        createdBy: testUserId,
      });

      const macro = await createTestMacro(testUserId);

      const path = testApp.resolveOrpcPath(contract.protocols.addCompatibleMacros, {
        id: protocol.id,
      });

      await testApp
        .post(path)
        .withoutAuth()
        .send({ macroIds: [macro.id] })
        .expect(StatusCodes.UNAUTHORIZED);
    });

    it("should return 403 for non-creator", async () => {
      const protocol = await testApp.createProtocol({
        name: "Forbidden Add Protocol",
        createdBy: testUserId,
      });

      const otherUserId = await testApp.createTestUser({ email: "other-ctrl@example.com" });
      const macro = await createTestMacro(testUserId);

      const path = testApp.resolveOrpcPath(contract.protocols.addCompatibleMacros, {
        id: protocol.id,
      });

      await testApp
        .post(path)
        .withAuth(otherUserId)
        .send({ macroIds: [macro.id] })
        .expect(StatusCodes.FORBIDDEN);
    });

    it("should return 404 for unknown protocol", async () => {
      const nonExistentId = faker.string.uuid();
      const macro = await createTestMacro(testUserId);

      const path = testApp.resolveOrpcPath(contract.protocols.addCompatibleMacros, {
        id: nonExistentId,
      });

      await testApp
        .post(path)
        .withAuth(testUserId)
        .send({ macroIds: [macro.id] })
        .expect(StatusCodes.NOT_FOUND);
    });
  });

  describe("removeCompatibleMacro", () => {
    it("should return 204 on successful removal", async () => {
      const protocol = await testApp.createProtocol({
        name: "Remove Macro Controller Protocol",
        createdBy: testUserId,
      });

      const macro = await createTestMacro(testUserId);
      await protocolMacroRepository.addMacros(protocol.id, [macro.id]);

      const path = testApp.resolveOrpcPath(contract.protocols.removeCompatibleMacro, {
        id: protocol.id,
        macroId: macro.id,
      });

      await testApp.delete(path).withAuth(testUserId).expect(StatusCodes.NO_CONTENT);

      // Verify it was actually removed
      const listPath = testApp.resolveOrpcPath(contract.protocols.listCompatibleMacros, {
        id: protocol.id,
      });
      const listResponse = await testApp.get(listPath).withAuth(testUserId).expect(StatusCodes.OK);
      expect(listResponse.body).toHaveLength(0);
    });

    it("should return 401 without auth", async () => {
      const protocol = await testApp.createProtocol({
        name: "Unauth Remove Protocol",
        createdBy: testUserId,
      });

      const macro = await createTestMacro(testUserId);
      await protocolMacroRepository.addMacros(protocol.id, [macro.id]);

      const path = testApp.resolveOrpcPath(contract.protocols.removeCompatibleMacro, {
        id: protocol.id,
        macroId: macro.id,
      });

      await testApp.delete(path).withoutAuth().expect(StatusCodes.UNAUTHORIZED);
    });

    it("should return 403 for non-creator", async () => {
      const protocol = await testApp.createProtocol({
        name: "Forbidden Remove Controller Protocol",
        createdBy: testUserId,
      });

      const otherUserId = await testApp.createTestUser({ email: "other-remove-ctrl@example.com" });
      const macro = await createTestMacro(testUserId);
      await protocolMacroRepository.addMacros(protocol.id, [macro.id]);

      const path = testApp.resolveOrpcPath(contract.protocols.removeCompatibleMacro, {
        id: protocol.id,
        macroId: macro.id,
      });

      await testApp.delete(path).withAuth(otherUserId).expect(StatusCodes.FORBIDDEN);
    });

    it("should return 404 for unknown protocol", async () => {
      const nonExistentId = faker.string.uuid();
      const fakeMacroId = faker.string.uuid();

      const path = testApp.resolveOrpcPath(contract.protocols.removeCompatibleMacro, {
        id: nonExistentId,
        macroId: fakeMacroId,
      });

      await testApp.delete(path).withAuth(testUserId).expect(StatusCodes.NOT_FOUND);
    });
  });
});
