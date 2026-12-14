import { protocolMacros } from "@repo/database";

import { assertFailure, assertSuccess, failure } from "../../../../common/utils/fp-utils";
import { TestHarness } from "../../../../test/test-harness";
import { ProtocolRepository } from "../../../core/repositories/protocol.repository";
import { ListProtocolsUseCase } from "./list-protocols";

describe("ListProtocolsUseCase", () => {
  const testApp = TestHarness.App;
  let testUserId: string;
  let useCase: ListProtocolsUseCase;
  let protocolRepository: ProtocolRepository;

  beforeAll(async () => {
    await testApp.setup();
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    testUserId = await testApp.createTestUser({});
    useCase = testApp.module.get(ListProtocolsUseCase);
    protocolRepository = testApp.module.get(ProtocolRepository);
  });

  afterEach(() => {
    testApp.afterEach();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  it("carries the compatible macro count alongside activity on paginated items", async () => {
    const linked = await testApp.createProtocol({ name: "Linked", createdBy: testUserId });
    const unlinked = await testApp.createProtocol({ name: "Unlinked", createdBy: testUserId });
    const compatible = await testApp.createMacro({ name: "Compatible", createdBy: testUserId });
    await testApp.database.insert(protocolMacros).values({
      protocolId: linked.id,
      macroId: compatible.id,
    });

    const result = await useCase.executePaginated(1, 20, { userId: testUserId });

    assertSuccess(result);
    expect(result.value.items.every((item) => "activity" in item)).toBe(true);
    expect(result.value.items).toEqual([
      expect.objectContaining({ id: linked.id, compatibleMacroCount: 1 }),
      expect.objectContaining({ id: unlinked.id, compatibleMacroCount: 0 }),
    ]);
  });

  it("should list all protocols without filter", async () => {
    // Arrange
    const protocol1 = {
      name: "Protocol 1",
      description: "Description 1",
      code: [{ steps: [{ name: "Step 1", action: "test" }] }],
      family: "multispeq" as const,
    };

    const protocol2 = {
      name: "Protocol 2",
      description: "Description 2",
      code: [{ steps: [{ name: "Step 2", action: "test" }] }],
      family: "multispeq" as const,
    };

    // Create test protocols
    await protocolRepository.create(protocol1, testUserId);
    await protocolRepository.create(protocol2, testUserId);

    // Act
    const result = await useCase.execute({});

    // Assert
    expect(result.isSuccess()).toBe(true);
    assertSuccess(result);
    const protocols = result.value;

    // Should find at least the two protocols we created
    expect(protocols.length).toBeGreaterThanOrEqual(2);
    expect(protocols.some((p) => p.name === protocol1.name)).toBe(true);
    expect(protocols.some((p) => p.name === protocol2.name)).toBe(true);
  });

  it("should filter protocols by search term", async () => {
    // Arrange
    const uniquePrefix = "UniqueTest";
    const protocol1 = {
      name: `${uniquePrefix} Protocol 1`,
      description: "Description 1",
      code: [{ steps: [{ name: "Step 1", action: "test" }] }],
      family: "multispeq" as const,
    };

    const protocol2 = {
      name: "Different Protocol 2",
      description: "Description 2",
      code: [{ steps: [{ name: "Step 2", action: "test" }] }],
      family: "multispeq" as const,
    };

    // Create test protocols
    await protocolRepository.create(protocol1, testUserId);
    await protocolRepository.create(protocol2, testUserId);

    // Act
    const result = await useCase.execute({ search: uniquePrefix });

    // Assert
    expect(result.isSuccess()).toBe(true);
    assertSuccess(result);
    const protocols = result.value;

    // Should only find the protocol with the unique prefix
    expect(protocols.some((p) => p.name === protocol1.name)).toBe(true);
    expect(protocols.every((p) => p.name !== protocol2.name)).toBe(true);
  });

  it.each([
    { sort: [{ field: "macros", direction: "desc" } as const] },
    { families: ["ambyte" as const], visibilities: ["private" as const] },
  ])("forwards %o to the full and paginated listings", async (options) => {
    const filter = { ...options, scope: "all" as const, userId: testUserId };
    const findAll = vi.spyOn(protocolRepository, "findAll");
    const findPage = vi.spyOn(protocolRepository, "findPage");

    assertSuccess(await useCase.execute(filter));
    assertSuccess(await useCase.executePaginated(1, 10, filter));

    expect(findAll).toHaveBeenCalledWith(filter, undefined, undefined);
    expect(findPage).toHaveBeenCalledWith(1, 10, filter, undefined);
  });

  it("should handle repository failures", async () => {
    // Arrange
    // Mock repository to fail
    vi.spyOn(protocolRepository, "findAll").mockResolvedValue(
      failure({
        name: "RepositoryError",
        code: "INTERNAL_ERROR",
        message: "Repository error",
        statusCode: 500,
      }),
    );

    // Act
    const result = await useCase.execute({});

    // Assert
    expect(result.isSuccess()).toBe(false);
    assertFailure(result);
    expect(result.error).toMatchObject({
      name: "RepositoryError",
      code: "INTERNAL_ERROR",
      message: "Repository error",
      statusCode: 500,
    });
  });
});
