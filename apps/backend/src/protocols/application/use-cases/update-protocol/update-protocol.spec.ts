import { faker } from "@faker-js/faker";

import { eq, protocols, sql } from "@repo/database";

import { assertFailure, assertSuccess } from "../../../../common/utils/fp-utils";
import { TestHarness } from "../../../../test/test-harness";
import { ProtocolRepository } from "../../../core/repositories/protocol.repository";
import { UpdateProtocolUseCase } from "./update-protocol";

describe("UpdateProtocolUseCase", () => {
  const testApp = TestHarness.App;
  let testUserId: string;
  let useCase: UpdateProtocolUseCase;
  let protocolRepository: ProtocolRepository;

  beforeAll(async () => {
    await testApp.setup();
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    testUserId = await testApp.createTestUser({});
    useCase = testApp.module.get(UpdateProtocolUseCase);
    protocolRepository = testApp.module.get(ProtocolRepository);
  });

  afterEach(() => {
    testApp.afterEach();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  it("checks a family change against stored code and skips unchanged JSON on a rename", async () => {
    const created = await protocolRepository.create(
      { name: "Legacy", family: "ambit", code: [{ other: 1, label: "A" }] },
      testUserId,
    );
    assertSuccess(created);
    const { id } = created.value[0];
    const rejected = await useCase.execute(id, { family: "multispeq" }, testUserId, true);
    assertFailure(rejected);
    expect(rejected.error).toHaveProperty("statusCode", 400);
    expect(rejected.error).toHaveProperty("issues.0.path", "/0/other");
    expect(rejected.error).toHaveProperty("issues.0.rule", "multispeq.field.unknown");
    assertSuccess(await useCase.execute(id, { family: "multispeq" }, testUserId));
    assertSuccess(
      await useCase.execute(
        id,
        { name: "New name", code: [{ label: "A", other: 1 }] },
        testUserId,
        true,
      ),
    );
  });
  it("preserves exact legacy numbers on renames even if the form echoes rounded JSON", async () => {
    const created = await protocolRepository.create(
      { name: "Original", family: "multispeq", code: [] },
      testUserId,
    );
    assertSuccess(created);
    const { id } = created.value[0];
    const original = '[{"value":9007199254740993}]';
    await testApp.database
      .update(protocols)
      .set({ code: sql`${original}::jsonb` })
      .where(eq(protocols.id, id));
    assertSuccess(await useCase.execute(id, { name: "First" }, testUserId, true));
    assertSuccess(
      await useCase.execute(id, { name: "Second", code: [{ value: 2 ** 53 }] }, testUserId, true),
    );
    const [saved] = await testApp.database
      .select({ unchanged: sql<boolean>`${protocols.code} = ${original}::jsonb` })
      .from(protocols)
      .where(eq(protocols.id, id));
    expect(saved.unchanged).toBe(true);
  });
  it.each([{ family: "ambit" as const }, { code: [{ label: "Changed" }] }])(
    "rejects a write when the checked protocol changed by %j",
    async (change) => {
      const created = await protocolRepository.create(
        { name: "Concurrent", family: "multispeq", code: [{ label: "A" }] },
        testUserId,
      );
      assertSuccess(created);
      const { id } = created.value[0];
      const prior = await protocolRepository.findForValidation(id);
      assertSuccess(prior);
      if (!prior.value) throw new Error("Missing protocol");
      assertSuccess(await protocolRepository.update(id, change));
      const stale = await protocolRepository.update(id, { code: [{ label: "B" }] }, prior.value);
      assertSuccess(stale);
      expect(stale.value).toEqual([]);
    },
  );
  it("should update a protocol with valid data", async () => {
    // Arrange
    const protocolData = {
      name: "Test Protocol",
      description: "A test protocol description",
      code: [{ steps: [{ name: "Step 1", action: "test" }] }],
      family: "multispeq" as const,
    };

    // Create a protocol to update
    const createResult = await protocolRepository.create(protocolData, testUserId);
    assertSuccess(createResult);
    const createdProtocol = createResult.value[0];

    const updateData = {
      name: "Updated Protocol",
      description: "Updated description",
      code: [{ steps: [{ name: "Updated Step", action: "updated" }] }],
    };

    // Act
    const result = await useCase.execute(createdProtocol.id, updateData, testUserId);

    // Assert
    expect(result.isSuccess()).toBe(true);
    assertSuccess(result);
    const updatedProtocol = result.value;

    // Verify all fields were updated correctly
    expect(updatedProtocol).toMatchObject({
      id: createdProtocol.id,
      name: updateData.name,
      description: updateData.description,
      code: updateData.code,
      createdBy: testUserId,
    });
  });

  it("should update a protocol with partial data", async () => {
    // Arrange
    const protocolData = {
      name: "Test Protocol",
      description: "A test protocol description",
      code: [{ steps: [{ name: "Step 1", action: "test" }] }],
      family: "multispeq" as const,
    };

    // Create a protocol to update
    const createResult = await protocolRepository.create(protocolData, testUserId);
    assertSuccess(createResult);
    const createdProtocol = createResult.value[0];

    // Only update the name
    const updateData = {
      name: "Partially Updated Protocol",
    };

    // Act
    const result = await useCase.execute(createdProtocol.id, updateData, testUserId);

    // Assert
    expect(result.isSuccess()).toBe(true);
    assertSuccess(result);
    const updatedProtocol = result.value;

    // Verify name was updated, but other fields remain unchanged
    expect(updatedProtocol).toMatchObject({
      id: createdProtocol.id,
      name: updateData.name,
      description: protocolData.description,
      code: protocolData.code,
      createdBy: testUserId,
    });
  });

  it("should return not found error for non-existent protocol", async () => {
    // Arrange
    const updateData = {
      name: "Updated Protocol",
    };

    // Act
    const result = await useCase.execute(faker.string.uuid(), updateData, testUserId);

    // Assert
    expect(result.isSuccess()).toBe(false);
    assertFailure(result);
    expect(result.error).toMatchObject({
      code: "NOT_FOUND",
      message: "Protocol not found",
      statusCode: 404,
    });
  });
});
